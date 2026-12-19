import React from 'react';

const STATUS_STYLES: Record<string, string> = {
  Available: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  Assigned: 'bg-violet-50 text-violet-700 ring-violet-200',
  'Awaiting Rider Acceptance': 'bg-amber-50 text-amber-800 ring-amber-200',
  Accepted: 'bg-sky-50 text-sky-700 ring-sky-200',
  'On Delivery': 'bg-blue-50 text-blue-700 ring-blue-200',
  Arrived: 'bg-indigo-50 text-indigo-700 ring-indigo-200',
  Delivered: 'bg-teal-50 text-teal-700 ring-teal-200',
  Incoming: 'bg-slate-100 text-slate-700 ring-slate-200',
  'Pending Allocation': 'bg-amber-50 text-amber-700 ring-amber-200',
  'Reassignment Required': 'bg-rose-50 text-rose-700 ring-rose-200',
  'Delivery Issue': 'bg-rose-50 text-rose-700 ring-rose-300',
  Busy: 'bg-blue-50 text-blue-700 ring-blue-200',
  'Temporarily Unavailable': 'bg-amber-50 text-amber-800 ring-amber-200',
  'Emergency Unavailable': 'bg-rose-50 text-rose-700 ring-rose-200',
  Scheduled: 'bg-sky-50 text-sky-700 ring-sky-200',
  Completed: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  Cancelled: 'bg-slate-100 text-slate-500 ring-slate-200',
  'ON TRACK': 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  'AT RISK': 'bg-amber-50 text-amber-800 ring-amber-200',
  DELAYED: 'bg-rose-50 text-rose-700 ring-rose-200',
  Open: 'bg-rose-50 text-rose-700 ring-rose-200',
  'In Progress': 'bg-amber-50 text-amber-800 ring-amber-200',
  Resolved: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  Implemented: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  'Architecture Ready': 'bg-sky-50 text-sky-700 ring-sky-200',
  Planned: 'bg-slate-100 text-slate-600 ring-slate-200',
};

export const StatusBadge: React.FC<{ status: string; className?: string }> = ({
  status,
  className = '',
}) => {
  const style = STATUS_STYLES[status] || 'bg-slate-100 text-slate-600 ring-slate-200';
  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${style} ${className}`}
    >
      {status}
    </span>
  );
};
