import { Eyes } from "../Eyes";

export default function Shiba() {
  return <>
    <g className="tail">
      <path fill="#faac52" d="M80 101q4-27 27-24c26 5 15 38-18 35Z"/>
      <path fill="#fff2ce" d="M87 101q13-19 21-9 5 8-7 10" strokeWidth="3"/>
    </g>
    <path fill="#f5a34c" d="M38 78q-15 44 9 41l17-2 18 2q22 0 8-41Z"/>
    <path stroke="none" fill="#fff5dc" d="M45 114q19-33 38 0Z"/>
    <path fill="#faae54" d="M16 53Q12-18 46 25q18-5 36 0 35-43 30 28 17 40-48 42T16 53Z"/>
    <path fill="#ca623b" stroke="none" d="M25 38q-4-35 14-10m64 10q4-35-14-10"/>
    <path fill="#fff4da" stroke="none" d="M15 65Q30 52 47 68q17-19 34 0 19-16 32-3-1 27-49 27T15 65Z"/>
    <path stroke="#fff4da" strokeWidth="7" d="m38 45 5-1m42 0 5 1"/>
    <Eyes y={58} gap={22}/>
    <path fill="#ff8190" strokeWidth="3" d="M56 75q1 20 8 18t8-18"/>
    <path fill="#182b42" d="M58 67q6-4 12 0l-6 5Z"/>
    <path fill="none" strokeWidth="3" d="M51 74q6 6 13-2 7 8 13 2"/>
    <path fill="#ff695a" d="M35 91q30 12 58 0l-27 20Z"/>
    <path fill="#fff4da" d="M35 112q10-10 17 4 0 6-15 4Zm58 0q-10-10-17 4 0 6 15 4Z"/>
  </>;
}
