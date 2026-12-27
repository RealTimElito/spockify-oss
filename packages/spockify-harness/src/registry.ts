import {
  isReadOnlyMode,
  type AgentMode,
  type RegisteredTool,
  type ToolCallResult,
  type ToolExecutionContext,
  type ToolExecutor,
  type UnifiedToolDefinition,
} from './types';

export class ToolRegistry {
  private readonly tools = new Map<string, RegisteredTool>();

  register(def: UnifiedToolDefinition, execute: ToolExecutor): void {
    this.tools.set(def.name, { ...def, execute });
  }

  listForMode(mode: AgentMode): RegisteredTool[] {
    const readOnly = isReadOnlyMode(mode);
    return [...this.tools.values()].filter(
      (t) => !t.hostOnly && !(readOnly && t.mutates),
    );
  }

  isMutating(name: string): boolean {
    return Boolean(this.tools.get(name)?.mutates);
  }

  /** Structural preflight, not a replacement for executor/domain validation.
   * Never unwrap envelopes, coerce values, or include argument values in errors.
   * Complex JSON Schema constraints remain the tool's responsibility.
   */
  argumentError(name: string, args: unknown): string | null {
    const schema = this.tools.get(name)?.parameters;
    if (!schema) return null;
    const invalid = (detail: string) => `Invalid tool arguments: ${detail}. Send the declared fields directly; do not wrap them in name/arguments.`;
    if (!args || typeof args !== 'object' || Array.isArray(args)) {
      return invalid('expected an object');
    }
    const values = args as Record<string, unknown>;
    for (const key of schema.required || []) {
      if (!Object.prototype.hasOwnProperty.call(values, key)) return invalid(`missing required field ${key}`);
    }
    const matches = (value: unknown, type: unknown): boolean => {
      switch (type) {
        case 'null': return value === null;
        case 'object': return value !== null && typeof value === 'object' && !Array.isArray(value);
        case 'array': return Array.isArray(value);
        case 'integer': return typeof value === 'number' && Number.isInteger(value);
        case 'number': return typeof value === 'number' && Number.isFinite(value);
        case 'string': return typeof value === 'string';
        case 'boolean': return typeof value === 'boolean';
        default: return true;
      }
    };
    for (const [key, definition] of Object.entries(schema.properties || {})) {
      if (!Object.prototype.hasOwnProperty.call(values, key) || !definition || typeof definition !== 'object') continue;
      const type = (definition as { type?: unknown }).type;
      if (type === undefined) continue;
      const types = Array.isArray(type) ? type : [type];
      if (!types.some(t => matches(values[key], t))) return invalid(`field ${key} has the wrong type`);
    }
    return null;
  }

  listAll(): RegisteredTool[] {
    return [...this.tools.values()];
  }

  openAiTools(mode: AgentMode): Array<{
    type: 'function';
    function: { name: string; description: string; parameters: Record<string, unknown> };
  }> {
    return this.listForMode(mode).map((t) => ({
      type: 'function' as const,
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters as Record<string, unknown>,
      },
    }));
  }

  async call(
    name: string,
    args: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<ToolCallResult> {
    const tool = this.tools.get(name);
    if (!tool) return { ok: false, content: '', error: `Unknown tool: ${name}` };
    if (tool.hostOnly && !ctx.hostPrivileged) {
      return {
        ok: false,
        content: '',
        error: `Tool "${name}" is host-only`,
      };
    }
    if (isReadOnlyMode(ctx.mode) && tool.mutates) {
      return {
        ok: false,
        content: '',
        error: `Tool "${name}" blocked in plan/ask mode`,
      };
    }
    const argumentError = this.argumentError(name, args);
    if (argumentError) return { ok: false, content: '', error: argumentError };
    if (tool.mutates && !ctx.yolo && ctx.confirm) {
      if (!ctx.permissions?.allows(name, args)) {
        const ok = await ctx.confirm(name, args);
        if (!ok) return { ok: false, content: '', error: 'User denied tool' };
        ctx.permissions?.remember(name, args);
      }
    }
    try {
      return await tool.execute(args, ctx);
    } catch (err) {
      return {
        ok: false,
        content: '',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
