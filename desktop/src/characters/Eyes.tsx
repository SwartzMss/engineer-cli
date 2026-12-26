export function Eyes({y, gap=19, color="#182b42"}:{y:number; gap?:number; color?:string}) {
  return <g transform={`translate(64 ${y})`}>
    <g className="eyes" stroke="none" fill={color}>
      {[-gap,gap].map(x=><g key={x}>
        <ellipse cx={x} rx="5" ry="7"/>
        <circle cx={x-1} cy="-3" r="1.8" fill="white"/>
      </g>)}
    </g>
    <path className="closed" d={`M${-gap-5} 0q5 5 10 0 M${gap-5} 0q5 5 10 0`} fill="none" stroke={color} strokeWidth="3"/>
  </g>;
}
