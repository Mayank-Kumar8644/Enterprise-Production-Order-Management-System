type StatCardProps = {
  label: string;
  value: number | string;
  tone?: 'default' | 'accent';
};

export function StatCard({ label, value, tone = 'default' }: StatCardProps) {
  return (
    <article className={tone === 'accent' ? 'stat-card stat-card-accent' : 'stat-card'}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
    </article>
  );
}