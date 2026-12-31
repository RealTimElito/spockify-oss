const sizes = { wide: '1344x768', square: '1024x1024', tall: '768x1344' };

export function imageRequestForSlide(plan, slide) {
  if (!slide.visualPrompt) return null;
  const aspect = slide.layout === 'photo' ? 'wide' : slide.layout === 'cover' ? 'tall' : 'square';
  const kind = slide.visualKind ?? (/\b(?:photo|photograph|camera|fotografi|foto)\b/i.test(slide.visualPrompt) ? 'photo' : 'illustration');
  const placement = aspect === 'wide'
    ? 'Full-bleed wide composition. Put the main subject on the right half; leave the left half visually quiet for separately editable slide text.'
    : aspect === 'tall'
      ? 'Portrait composition for the right side of a cover. Keep the subject fully inside the frame with useful breathing room.'
      : 'Square composition for a right-side editorial image. Keep the focal subject centered and clear at presentation size.';
  const medium = kind === 'photo' ? 'Original realistic photograph' : kind === 'conceptual' ? 'Original conceptual visual metaphor' : 'Original editorial illustration';
  const prompt = `${medium}. Subject: ${slide.visualPrompt.trim()}. Visual style: ${plan.visualStyle.trim()}. Purpose: support the slide message “${slide.message.trim()}”. ${placement} Do not render text, labels, logos, charts, tables, diagrams, interface elements or a slide frame inside the image.`;
  return { sourceType: 'generated', subject: slide.visualPrompt.trim(), kind, aspect, size: sizes[aspect], prompt,
    slideId: slide.id, layout: slide.layout, style: plan.visualStyle.trim() };
}
