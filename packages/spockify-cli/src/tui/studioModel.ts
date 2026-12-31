export function studioPlanningModel(apiModel: string, directOllama: boolean): string {
  if (/^(?:auto|spockify-auto)$/i.test(apiModel)) return directOllama ? 'gpt-oss:20b' : 'gpt-oss-20b';
  return apiModel;
}
