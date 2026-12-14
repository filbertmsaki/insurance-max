import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

/**
 * Status and category labels. Soft tones are the default for statuses; the
 * solid `default` and `destructive` variants are for counts and alerts.
 */
const badgeVariants = cva(
  'inline-flex w-fit shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium leading-4 transition-colors [&>svg]:h-3 [&>svg]:w-3',
  {
    variants: {
      variant: {
        default: 'border-transparent bg-primary-600 text-white',
        secondary: 'border-transparent bg-slate-100 text-slate-700',
        destructive: 'border-transparent bg-danger text-white',
        outline: 'border-slate-200 bg-white text-slate-700',
        success: 'border-success-border/60 bg-success-bg text-success',
        warning: 'border-warning-border/60 bg-warning-bg text-warning',
        danger: 'border-danger-border/60 bg-danger-bg text-danger',
        info: 'border-info-border/60 bg-info-bg text-info',
        primary: 'border-info-border/60 bg-primary-50 text-primary-700',
        muted: 'border-slate-200 bg-slate-100 text-slate-600',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
);

export interface BadgeProps
  extends
    React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <div className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}

// eslint-disable-next-line react-refresh/only-export-components -- shadcn/ui pattern: variants helper co-located with its component
export { Badge, badgeVariants };
