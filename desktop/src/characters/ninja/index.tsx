import { Eyes } from "../Eyes";

export default function Ninja() {
  return <>
    <path className="scarf" fill="#f56651" d="M74 83q27-6 31-24l14 4-6 10 10 3q-13 20-43 18Z"/>
    <path fill="#383960" d="M43 78q-12 27-10 34t19 4l12-9 14 10q19 4 17-7L85 78"/>
    <path fill="#34345c" d="M19 58Q15 13 62 12q45-1 47 43 4 38-46 38T19 58Z"/>
    <path fill="#585687" stroke="none" d="M25 47Q30 12 76 17 46 22 36 47"/>
    <path fill="#fdd4aa" d="M27 60q0-13 14-13h46q15 0 14 15 0 19-37 19T27 60Z"/>
    <Eyes y={62} gap={18}/>
    <path fill="none" strokeWidth="3" d="m38 53 13 4m26 0 13-4"/>
    <path fill="#ff7056" d="M28 77q36 11 71-1l-5 14q-31 14-61-1Z"/>
    <path fill="#ffd570" d="m64 21 11 11-11 11-11-11Z"/>
    <path stroke="#fff" strokeWidth="3" d="m61 32 3-3"/>
    <g className="seal">
      <path fill="#6769a1" d="M35 88q-17 15 7 19l19-8-5-12Z"/>
      <path fill="#ffd9b5" d="m54 90 3-12q6-5 7 2v16l-7 3Z"/>
    </g>
    <g className="seal other">
      <path fill="#6769a1" d="M93 88q17 15-7 19l-19-8 5-12Z"/>
      <path fill="#ffd9b5" d="m74 90-3-12q-6-5-7 2v16l7 3Z"/>
    </g>
  </>;
}
