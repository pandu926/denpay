export function Ribbon() {
  return (
    <svg
      className="heroRibbon"
      viewBox="0 0 1250 950"
      fill="none"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient
          id="ribbonLight"
          x1="120"
          y1="790"
          x2="1200"
          y2="170"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#090a0b" stopOpacity="0" />
          <stop offset=".23" stopColor="#545955" />
          <stop offset=".41" stopColor="#c3cdbf" />
          <stop offset=".58" stopColor="#262923" />
          <stop offset=".75" stopColor="#7f8679" />
          <stop offset=".89" stopColor="#bec1b9" />
          <stop offset="1" stopColor="#333832" />
        </linearGradient>
      </defs>
      {Array.from({ length: 98 }, (_, i) => {
        const t = i / 97;
        return (
          <path
            key={i}
            d={`M-30 ${750 + 300 * t} C ${280 + t * 450} ${840 - 720 * t} ${400 + t * 385} ${220 + 820 * t} ${805 + 305 * t} ${280 + 260 * t} S ${1090 + 350 * t} ${-160 + t * 500} 1400 ${-250 + 830 * t}`}
            stroke="url(#ribbonLight)"
            strokeOpacity={0.12 + 0.6 * Math.sin(Math.PI * (t + 0.02)) ** 2}
            strokeWidth={1.3 + 2 * t}
          />
        );
      })}
    </svg>
  );
}
