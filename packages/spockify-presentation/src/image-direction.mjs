const sizes = { wide: '1344x768', square: '1024x1024', tall: '768x1344' };

export function briefRequestsImage(brief) {
  const request = String(brief);
  const slideCountIsSwedish = /\b(?:presentation|talaranteckningar|slides?|deck)\b/i.test(request);
  const imageText = slideCountIsSwedish
    ? request.replace(/\b(?:\d{1,2}|tre|fyra|fem|sex|sju|åtta|nio|tio|elva|tolv)\s+bilder\b/gi, 'bildsidor')
    : request;
  return imageText.split(/[.!?\n]+/).some(sentence => {
    if (/\b(?:no|without|avoid|do not|don't|ingen|inga|utan|undvik)\b[^.!?\n]{0,80}\b(?:image|images|photograph|photo|photos|illustration|illustrations|originalillustration|bild|bilder|foto|foton|fotografi)\b/i.test(sentence)) return false;
    return /\b(?:include|use|add|generate|create|show|använd|inkludera|skapa|visa)\b[^.!?\n]{0,150}\b(?:image|images|photograph|photo|photos|illustration|illustrations|originalillustration|bild|bilder|foto|foton|fotografi)\b/i.test(sentence);
  });
}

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
