// ABOUTME: Draws the loaded end of an Olympic bar for the exercise header.
// ABOUTME: Shares the plate profile and sleeve reflections across the stack.
import { BrandMark } from './icons'

export function WeightPlates() {
  return (
    <svg
      className="weight-plates"
      viewBox="0 0 420 300"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id="rubber" x2="0" y2="1">
          <stop stopColor="#777b81" />
          <stop offset=".04" stopColor="#42464a" />
          <stop offset=".18" stopColor="#171a1d" />
          <stop offset=".45" stopColor="#0a0b0e" />
          <stop offset=".7" stopColor="#141519" />
          <stop offset=".92" stopColor="#292b30" />
          <stop offset="1" stopColor="#09090b" />
        </linearGradient>
        <linearGradient id="plate-face" x1=".28" x2=".63" y2="1">
          <stop stopColor="#52565c" />
          <stop offset=".28" stopColor="#292c30" />
          <stop offset=".56" stopColor="#15171b" />
          <stop offset="1" stopColor="#090a0d" />
        </linearGradient>
        <linearGradient id="bevel" x2=".52" y2=".85">
          <stop stopColor="#b7bbbd" />
          <stop offset=".42" stopColor="#5e6063" />
          <stop offset=".8" stopColor="#101114" />
          <stop offset="1" stopColor="#373a40" />
        </linearGradient>
        <linearGradient id="steel" x2="0" y2="1">
          <stop stopColor="#3c4246" />
          <stop offset=".09" stopColor="#a6abad" />
          <stop offset=".19" stopColor="#f6f9f8" />
          <stop offset=".25" stopColor="#adb2b4" />
          <stop offset=".47" stopColor="#30353a" />
          <stop offset=".54" stopColor="#111419" />
          <stop offset=".7" stopColor="#393e45" />
          <stop offset=".88" stopColor="#aeb3b5" />
          <stop offset="1" stopColor="#383a3f" />
        </linearGradient>
        <linearGradient id="sleeve-shade">
          <stop stopColor="#030406" stopOpacity=".15" />
          <stop offset=".32" stopColor="#030406" stopOpacity="0" />
          <stop offset="1" stopColor="#030406" stopOpacity=".85" />
        </linearGradient>
        <radialGradient id="plate-shadow">
          <stop stopColor="#06070a" stopOpacity=".95" />
          <stop offset="1" stopColor="#06070a" stopOpacity="0" />
        </radialGradient>
        <g id="plate">
          <path
            d="M0-166h33a117 166 0 0 1 0 332H0Z"
            fill="url(#rubber)"
            stroke="#090a0d"
            strokeWidth="3"
          />
          <path d="M31-165a117 165 0 0 1 0 330" stroke="url(#bevel)" strokeWidth="2" />
          <path d="M8-165a117 165 0 0 1 0 330" stroke="#000" strokeOpacity=".38" />
          <g transform="scale(.705 1)">
            <circle
              r="165"
              fill="url(#plate-face)"
              stroke="url(#bevel)"
              strokeWidth="3"
            />
            <circle r="157" stroke="#000" strokeOpacity=".6" strokeWidth="2" />
            <circle r="154" stroke="url(#bevel)" strokeWidth="2" />
            <circle r="99" stroke="url(#bevel)" strokeWidth="4" />
            <circle r="96" fill="#0c0d10" />
            <circle r="89" fill="url(#plate-face)" stroke="url(#bevel)" strokeWidth="2" />
            <circle r="57" stroke="#0c0d10" strokeWidth="5" />
            <circle r="53" stroke="url(#bevel)" strokeWidth="2" />
          </g>
        </g>
      </defs>
      <g transform="translate(230 135) rotate(-30)">
        <ellipse cx="6" cy="20" rx="178" ry="210" fill="url(#plate-shadow)" />
        <path d="M95-12h212v24H95z" fill="url(#steel)" />
        <use href="#plate" x="86" />
        <use href="#plate" x="43" />
        <use href="#plate" />
        <g transform="scale(.705 1) rotate(-13)">
          <circle r="148" stroke="#c2fa66" strokeWidth="3" />
          <circle r="125" stroke="#a5aaae" strokeDasharray="2 12" opacity=".18" />
          {[0, 180].map((angle) => (
            <g key={angle} transform={`rotate(${angle})`}>
              <BrandMark x="-25" y="-143" width="50" height="36" color="#c2fa66" />
              <g
                transform="translate(125 -8) rotate(90)"
                fill="#e0e2df"
                textAnchor="middle"
              >
                <text fontSize="31" fontWeight="800" y="7">
                  20
                </text>
                <text fontSize="13" fontWeight="800" x="33" y="6">
                  KG
                </text>
              </g>
            </g>
          ))}
          <circle r="45" fill="url(#steel)" stroke="#08090c" strokeWidth="4" />
          <circle r="39" fill="#1f2025" stroke="url(#bevel)" strokeWidth="3" />
          <circle r="35" fill="url(#bevel)" />
          <circle r="30" fill="#090a0c" />
        </g>
        <ellipse cx="-94" cy="24" rx="121" ry="40" fill="url(#plate-shadow)" />
        <path d="M-186-22H0a16 22 0 0 1 0 44h-186Z" fill="url(#steel)" />
        <path d="M-186-22H0a16 22 0 0 1 0 44h-186Z" fill="url(#sleeve-shade)" />
        {Array.from({ length: 43 }, (_, i) => (
          <path
            key={i}
            d={`M${-164 + i * 3.65}-22a16 22 0 0 0 0 44`}
            stroke="#06080a"
            strokeOpacity=".34"
          />
        ))}
        <ellipse cx="-186" rx="16" ry="22" fill="url(#bevel)" stroke="#dae0e3" />
        <ellipse cx="-186" rx="13" ry="18.5" fill="#101114" stroke="#090a0c" />
        <ellipse cx="-186" rx="10.5" ry="15" stroke="#73777d" />
        <BrandMark x="-194" y="-8" width="16" height="16" color="#c2fa66" />
      </g>
    </svg>
  )
}
