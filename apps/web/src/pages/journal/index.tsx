import { Link, NavLink, Route, Routes } from 'react-router-dom';
import { NotFoundState } from '../../components/ui/states';
import Accounts from './Accounts';
import Calendar from './Calendar';
import { EntryEditor, Entries } from './Entries';
import Goals from './Goals';
import Overview from './Overview';
import Trades from './Trades';

const TABS = [
  { to: '/journal', label: 'Overview', end: true },
  { to: '/journal/calendar', label: 'Calendar' },
  { to: '/journal/trades', label: 'Trade history' },
  { to: '/journal/entries', label: 'Journal entries' },
  { to: '/journal/goals', label: 'Goals' },
  { to: '/journal/accounts', label: 'MT5 accounts' },
];

/** The trading journal: one lazily loaded area with its own tabs. Everything in it is private to the signed-in member. */
export default function Journal() {
  return (
    <div className="stack">
      <div className="page-head"><h1>Trading journal</h1><p className="muted">Your private place to review how you trade. Only you can see it. <Link to="/ai" state={{ mode: 'journal' }}>Ask 4HUB AI about my journal</Link></p></div>
      <nav className="tabs" aria-label="Journal sections">
        {TABS.map((t) => <NavLink key={t.to} to={t.to} end={t.end}>{t.label}</NavLink>)}
      </nav>
      <Routes>
        <Route index element={<Overview />} />
        <Route path="calendar" element={<Calendar />} />
        <Route path="trades" element={<Trades />} />
        <Route path="entries" element={<Entries />} />
        <Route path="entries/new" element={<EntryEditor />} />
        <Route path="entries/:id" element={<EntryEditor />} />
        <Route path="goals" element={<Goals />} />
        <Route path="accounts" element={<Accounts />} />
        <Route path="*" element={<NotFoundState />} />
      </Routes>
    </div>
  );
}
