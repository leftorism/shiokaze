import { postcardNames } from '../game/expedition'

const poems = ['白帆折起一角夏天。', '雨停在蓝色的花心。', '一溪绿荫，转了又转。', '一瓣春天，落进热汤。', '晚山红，风有琉璃声。', '云走得慢，铃声先到家。', '一声鸥哨，掀起白浪的边。', '白帆搅动晴空，沙粒唱起了歌。', '雪落汤街，灯火一盏盏醒来。']
const washes = [
  ['#6fbfd1','#ffe4aa','#168484','#506654'], ['#8da9d9','#ffedd6','#728cab','#235c66'],
  ['#acdbc3','#fff1b8','#5d9b77','#235d53'], ['#a2cadd','#ffe2dd','#dd8d9e','#705668'],
  ['#e6ab7e','#ffdf90','#c55834','#734337'], ['#739dc2','#ffdead','#6583a1','#314e66'],
  ['#5ea1be','#ffe5ad','#52969b','#304f5d'], ['#73b8c4','#fff1be','#b9964f','#825334'],
  ['#40587e','#f5cbac','#608596','#444360'],
]

function spread(count: number, paint: (index: number) => string) {
  return Array.from({ length: count }, (_, index) => paint(index)).join('')
}

function motif(index: number, ink: string) {
  switch (index) {
    case 0: return `<path fill="${ink}" d="M0 95L28 68 55 79 70 97 121 111 0 115Z"/><path fill="#fff6d6" d="M33 79V43H45V82ZM149 105L178 64V105ZM182 105V78L201 105Z"/><path fill="#bb4431" d="M28 44L39 34 50 44ZM33 55H45V62H33ZM144 108H206L196 115H156Z"/>`
    case 1: return `<path fill="${ink}" d="M0 86Q40 58 83 93T186 77L240 72V145H0Z"/><path fill="#eadcc0" d="M107 145L155 89H167L157 145Z"/>${spread(7, row => `<path stroke="#947975" stroke-width="2" d="M${111 + row * 7} ${140 - row * 8}h${46 - row * 5}"/>`)}${spread(55, bud => `<circle cx="${bud % 2 ? 12 + bud * 29 % 88 : 181 + bud * 37 % 59}" cy="${93 + bud * 33 % 57}" r="${6 + bud % 6}" fill="${['#6072bd','#a4a3eb','#a8d6ef','#dcd5ff'][bud % 4]}"/>`)}`
    case 2: return `${spread(12, stalk => `<path stroke="${ink}" stroke-width="${3 + stalk % 4}" d="M${stalk * 5} 121l${stalk * 3 - 13} -137"/>`)}<path fill="#ffe6b5" d="M145 67H227V112H145Z"/><path fill="${ink}" d="M126 69L172 36H211L240 68Z"/><g fill="none" stroke="#824d36" stroke-width="5"><circle cx="125" cy="90" r="37"/>${spread(10, spoke => `<path d="M125 90v37" transform="rotate(${spoke * 36} 125 90)"/>`)}</g><path d="M0 138Q53 94 102 135" fill="none" stroke="#c84529" stroke-width="8"/>`
    case 3: return `<ellipse fill="#805444" cx="101" cy="123" rx="82" ry="23"/><ellipse fill="#80c8bd" cx="101" cy="118" rx="78" ry="17"/><path d="M73 111q-17 -11 2 -26t-1 -21M112 113q-18 -13 0 -28t0 -24" stroke="#fffcee" opacity=".86" stroke-width="5" fill="none"/>`
    case 4: return `<path fill="${ink}" d="M74 125V81H165V125H146V89H97V125ZM50 80Q75 81 115 48Q155 80 188 80L172 87H65Z"/><path fill="#ed9936" d="M105 106q6 -30 27 0l4 8h-35Z"/>`
    case 6: return `<path fill="${ink}" d="M0 113L26 99 57 102 94 76 136 82 167 109 201 116 158 122 47 117Z"/>
      <path fill="#a6b273" d="M46 105L91 77 139 83 157 99 117 91Z"/>
      <path fill="#fff9db" d="M92 87L99 36H115L123 90Z"/><path fill="#e9dabb" d="M111 37H115L123 90 114 89Z"/>
      <path fill="#aa4933" d="M93 28L107 17 121 28ZM96 52H118L119 60H95Z"/>
      <path fill="#ffcf62" stroke="${ink}" stroke-width="2" d="M98 28H116V39H98ZM93 40H121M107 29V37"/>
      <path fill="${ink}" d="M103 89V79Q107 73 111 79V89Z"/>
      <path stroke="#fff9e1" fill="none" stroke-width="3" d="M0 109q12 8 24 2t22 5l36 3M122 116q16-5 33 3t36-2l48-5M49 132q35-9 58-2"/>
      ${spread(4, i => `<path transform="translate(${152 + 19*i} ${37 + (i*17)%41}) rotate(${-18+i*9})" fill="none" stroke="#ffffeb" stroke-width="2.7" d="M-10-3Q-4-5 0 1Q4-5 10-3"/>`)}`
    case 8: return `<g data-postcard="ginzan">
      <path fill="#e3ecf6" d="M0 80L39 42L61 57L87 23L131 61L161 35L240 76V101H0Z"/>
      <path fill="#91a5c4" d="M0 83L39 54L56 64L76 49L94 62L123 46L148 62L162 54L240 81V108H0Z"/>
      <path fill="#547492" d="M0 92H240V146H0Z"/>
      <path fill="#e8f0fa" d="M0 89L111 94L59 146H0ZM240 86L141 95L191 146H240Z"/>
      ${[0, 1].map(side => `<g transform="${side ? 'translate(240 5) scale(-1 1)' : 'translate(0 0)'}">
        ${[0,1,2].map(i => `<g transform="translate(${77-i*40} ${66-i*17}) scale(${.5+i*.3})">
          <path fill="${ink}" d="M0 0H60V67H0Z"/>
          ${[0,1,2].map(f => `<g transform="translate(0 ${f*21})">
            <path fill="#f6fcff" d="M-7 0L7-10H50L66 0L59 4L12 2Z"/>
            ${spread(5,k => `<rect x="${k*11+4}" y="6" width="8" height="10" fill="${(i+f+k)%4 ? '#ffda87' : '#ce9564'}"/>`)}
            <path d="M1 18H60M1 5H58" stroke="#995336" stroke-width="2"/>
          </g>`).join('')}
        </g>`).join('')}
        <path d="M55 116V75H66" stroke="#51393a" fill="none" stroke-width="3"/>
        <circle cx="66" cy="82" r="14" fill="#ffd479" opacity=".32"/><rect x="62" y="76" width="8" height="12" rx="2" fill="#fff1b6"/>
        <path d="M74 119h16M80 126h14M68 135h13" stroke="#ffda8c" stroke-width="2"/>
      </g>`).join('')}
      <path d="M72 110Q120 82 171 110M72 102Q120 74 171 102" stroke="#a44834" stroke-width="4" fill="none"/>
      <path d="M72 99Q120 71 171 99" stroke="#fffaf2" stroke-width="3" fill="none"/>
      ${spread(62, i => `<circle cx="${(i*73)%238}" cy="${i*43%146}" r="${i%3*.45+.65}" opacity=".88" fill="#fff"/>`)}
    </g>`
    case 7: return `<path fill="#ebc36c" d="M0 113Q70 89 164 94T240 107V146H0Z"/><path fill="#ffdf95" d="M0 138Q78 104 162 118L240 105V146H0Z"/>
      <path fill="#fff5d9" d="M117 103L126 48H155L165 103Z"/><path fill="#dbb880" d="M152 49L164 102 150 104 145 52Z"/>
      <path fill="${ink}" d="M117 51L141 28 164 51ZM135 104V91Q140 82 146 91V104Z"/>
      <g transform="translate(141 52) rotate(33)">${spread(4, i => `<g transform="rotate(${90*i})"><path d="M0 0V-54" stroke="${ink}" stroke-width="2"/>
        <path fill="#fffce6" stroke="#bb9c6a" d="M1-9L4-52H14L10-15Z"/></g>`)}<circle r="4.5" fill="#a44c36"/></g>
      ${spread(10, i => `<path stroke="#ba853b" stroke-width="1.3" fill="none" d="M${4+i*25} ${121+i%3*8}l-2-19m2 12q-11-4-9-11m9 16q10-5 9-12"/>`)}`
    default: return `${spread(26, puff => `<ellipse fill="#fff9ed" opacity=".83" cx="${puff * 43 % 260}" cy="${89 + puff * 11 % 51}" rx="28" ry="${12 + puff % 12}"/>`)}<path fill="${ink}" d="M0 146L109 98L161 95L240 146ZM94 106V52H105V106ZM153 106V52H164V106ZM73 55L127 25L185 55Z"/><path fill="#bf6834" d="M111 80Q116 37 145 80L149 85H108Z"/><path stroke="#d24429" stroke-width="5" d="M128 85q-1 15 14 8t19 5"/>`
  }
}

export function painting(index: number) {
  const name = postcardNames[index] ?? '汐风写生'
  const [sky, sun, tree, ink] = washes[index] ?? washes[0]
  const blossom = index === 3 || index === 4
  return `<svg viewBox="0 0 240 146" role="img" aria-label="${name}水彩写生">
    <defs><linearGradient id="wash${index}" x2="0" y2="1"><stop stop-color="${sky}"/><stop offset="1" stop-color="${sun}"/></linearGradient>
      <filter id="paper${index}" color-interpolation-filters="sRGB">
        <feTurbulence type="fractalNoise" baseFrequency=".28 .47" numOctaves="3" seed="${index + 1}" result="fibers"/>
        <feDisplacementMap in="SourceGraphic" in2="fibers" scale="4" xChannelSelector="R" yChannelSelector="G" result="pigment"/>
        <feColorMatrix in="fibers" type="saturate" values="0"/>
        <feComponentTransfer><feFuncA type="linear" slope=".47"/></feComponentTransfer>
        <feBlend mode="soft-light" in2="pigment"/>
      </filter>
    </defs><g filter="url(#paper${index})">
    <path fill="url(#wash${index})" d="M0 0H240V146H0Z"/><circle fill="#fff5c2" cx="${index % 2 ? 53 : 180}" cy="36" r="19"/>
    <path fill="#fffcec" opacity=".56" d="M0 39Q19 24 30 32T66 36L110 40ZM145 57Q167 48 191 52T240 48V58Z"/>
    <path opacity=".53" fill="${tree}" d="M0 73Q22 51 49 62T97 78Q126 45 155 64T214 59L240 47V117H0Z"/>
    <path opacity=".69" fill="${ink}" d="M0 84L40 73Q70 70 93 88Q132 76 156 84L218 64L240 66V121H0Z"/>
    <path fill="${index === 4 ? '#d99948' : index === 7 ? '#e4af54' : '#4eafba'}" d="M0 92H240V146H0Z"/>
    ${spread(32, stroke => `<path stroke="#fff9df" opacity=".58" stroke-width="${stroke % 3 + 1}" d="M${stroke * 37 % 226} ${96 + stroke * 13 % 49}h${stroke % 5 * 6 + 4}"/>`)}
    ${motif(index, ink)}
    ${blossom ? `<path stroke="${ink}" stroke-width="6" fill="none" d="M245 0Q195 47 120 32M200 31L149 64M0 0L59 22"/>${spread(90, petal => `<circle cx="${petal * 53 % 263 - 11}" cy="${petal * 17 % 41 - 12 + 11 * Math.sin(petal * 1.26)}" r="${petal % 11 + 4}" fill="${[tree,index === 3 ? '#ffcadc' : '#f18f2b',index === 3 ? '#fff0ef' : '#e54f20'][petal % 3]}" opacity=".66"/>`)}${spread(19, petal => `<ellipse cx="${petal * 41 % 239}" cy="${petal * 11 % 102 + 29}" rx="4" ry="2" fill="${tree}"/>`)}` : ''}
    <path fill="none" stroke="${ink}" stroke-width="1.5" d="M78 26q5 -3 9 1q3 -5 9 -4M98 17q4 -3 7 1q3 -4 7 -3"/>
  </g></svg>`
}

export function postcard(index: number, complete: boolean) {
  return `<figure class="stamp ${complete ? 'painted' : 'blank'}">${complete ? painting(index) + '<i>汐風</i>' : `<div>0${index + 1}</div>`}
    <figcaption>${complete ? postcardNames[index] ?? '汐风写生' : '留给下一站'}<small>${complete ? poems[index] ?? '' : ''}</small></figcaption></figure>`
}
