import type { ComponentProps } from 'react';

// Native-button subset of shadcn/ui Button, styled with the shared control tokens.
export function Button({ variant = 'default', className = '', ...props }: ComponentProps<'button'> & { variant?: 'default' | 'outline' }) {
  return <button data-slot="button" data-variant={variant} className={`button ${variant === 'default' ? 'button-primary' : ''} ${className}`} {...props} />;
}
