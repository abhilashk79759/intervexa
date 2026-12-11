export default function DashboardLoading({
  label = 'Loading page…',
  inline = false,
}: {
  label?: string;
  inline?: boolean;
}) {
  return (
    <div className={inline ? 'dashboard-loading dashboard-loading-inline' : 'dashboard-loading'} role="status">
      <span className="dashboard-loading-spinner" aria-hidden="true" />
      <span className={inline ? 'text-sm' : 'sr-only'}>{label}</span>
    </div>
  );
}
