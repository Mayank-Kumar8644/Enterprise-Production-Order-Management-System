type Props = {
  label: string;
  value: number | string;
  tone?: 'default' | 'accent';
};

export function StatCard({ label, value, tone = 'default' }: Props) {
  return (
    <article className={`stat-card ${tone === 'accent' ? 'stat-card-accent' : ''}`}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
    </article>
  );
}
