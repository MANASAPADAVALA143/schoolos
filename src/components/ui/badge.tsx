import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors',
  {
    variants: {
      variant: {
        default: 'border-[#0B1F3A]/15 bg-[#0B1F3A]/5 text-[#0B1F3A]',
        gold: 'border-[#C9A96E]/50 bg-[#F6EFE2] text-[#7A5B22]',
        green: 'border-emerald-200 bg-emerald-50 text-emerald-800',
        teal: 'border-teal-200 bg-teal-50 text-teal-800',
        amber: 'border-amber-200 bg-amber-50 text-amber-800',
        rose: 'border-rose-200 bg-rose-50 text-rose-800',
        slate: 'border-slate-200 bg-slate-100 text-slate-700',
        navy: 'border-[#0B1F3A] bg-[#0B1F3A] text-white',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
