import type { ComponentProps } from 'react';

// shadcn/ui Textarea, using Chess Forge's field and focus tokens.
export function Textarea(props: ComponentProps<'textarea'>) {
  return <textarea data-slot="textarea" className="field-sizing-content max-h-40 min-h-16 w-full resize-none rounded-md border border-line bg-inset px-3 py-2 text-base placeholder:text-muted focus-visible:border-accent disabled:cursor-not-allowed disabled:opacity-60" {...props} />;
}
