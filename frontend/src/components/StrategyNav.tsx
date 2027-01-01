import {
  ArrowLeftRight,
  ShieldCheck,
  Layers3,
  Landmark,
  Split,
  CreditCard,
  Coins,
  Activity,
  ChartPie,
} from 'lucide-react';

export const tools = [
  ['transfer', 'Transfer', ArrowLeftRight],
  ['reserve', 'Principal Shield', ShieldCheck],
  ['kamino', 'Kamino', Layers3],
  ['borrow', 'Borrow', Landmark],
  ['profit', 'Profit routing', Split],
  ['purchase', 'Card spend', CreditCard],
  ['dca', 'Spend to DCA', Coins],
  ['risk', 'Crash Shield', Activity],
  ['summary', 'Summary', ChartPie],
] as const;

export function currentTool() {
  const hash = location.hash.slice(1).toLowerCase();
  const aliases: Record<string, string> = { bridge: 'transfer', advanced: 'profit' };
  return tools.findIndex(([id]) => id === (aliases[hash] ?? hash));
}
export function ToolLinks({ selected }: { selected: number }) {
  return (
    <nav className={selected < 0 ? 'qshort' : 'toolMenu'} aria-label="Advanced tools">
      {selected < 0 && <span>Explore simulations</span>}
      {(selected < 0 ? [4, 3, 7, 6, 1, 0] : [4, 1, 0, 2, 3, 5, 6, 7, 8]).map((i) => {
        const [id, name, Icon] = tools[i];
        return (
          <a key={id} href={'#' + id} aria-current={selected === i ? 'page' : undefined}>
            <Icon size={17} />
            {name}
          </a>
        );
      })}
    </nav>
  );
}
