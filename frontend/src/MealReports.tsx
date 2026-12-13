import './meal-reports.css';

type Nutrient = 'kcal' | 'protein' | 'fat' | 'carbs';

export type Shopping = { buy: { ingredient_id: string; name: string }[] };
export type Nutrition = {
  per_person: Record<Nutrient, number>;
  unavailable: string[];
  servings: number;
};

const metrics: { key: Nutrient; label: string; unit: string }[] = [
  {key:'kcal', label:'能量', unit:'千卡'},
  {key:'protein', label:'蛋白质', unit:'克'},
  {key:'fat', label:'脂肪', unit:'克'},
  {key:'carbs', label:'碳水', unit:'克'},
];

export default function MealReports({shopping, nutrition}: {
  shopping?: Shopping | null;
  nutrition?: Nutrition | null;
}) {
  const names = [...new Set((shopping?.buy ?? []).map(item => item.name))];
  const unavailable = [...new Set(nutrition?.unavailable ?? [])];

  return <div className="meal-reports">
    <section className="purchase-report">
      <h2>
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 10h16l-1.8 9a2 2 0 0 1-2 1.6H7.8a2 2 0 0 1-2-1.6L4 10ZM2 10h20M6.5 10l3-6m8 6-3-6M10 14v3m4-3v3"/>
        </svg>
        待买清单
        {names.length > 0 && <span>{names.length} 种</span>}
      </h2>
      {!shopping && <p>还没有生成待买清单。</p>}
      {shopping && names.length === 0 && <p className="purchase-ready">食材够用，无需添购。</p>}
      {names.length > 0 && <ul>{names.map(name => <li key={name}>{name}</li>)}</ul>}
    </section>
    <section className="nutrition-report">
      <h2>
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 2c1 4-2 6-3 8-1.3-.5-2-1.5-2.5-3C4.5 9 4 12 4 14a8 8 0 0 0 16 0c0-4-3.5-9-8-12Z"/>
          <path d="M9 21c-1.5-3 1.5-5 3-8 3 3 4.5 5 3 8"/>
        </svg>
        每人营养估算
      </h2>
      {nutrition ? <>
        <dl>
          {metrics.map(({key, label, unit}) => <div key={key}>
            <dt>{label}</dt>
            <dd>{Math.round(nutrition.per_person[key])} <small>{unit}</small></dd>
          </div>)}
        </dl>
        {unavailable.length > 0 && <p className="nutrition-missing">未计入{unavailable.join('、')}。</p>}
      </> : <p>还没有营养估算。</p>}
    </section>
  </div>;
}
