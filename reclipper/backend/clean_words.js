// Words that must never appear in text on screen: sexual words, ass/butt words, swearing and
// slurs, including the usual disguised spellings (s3x, a$$, f*ck, sh!t). Matched as whole words
// after normalising the text, so "class", "assassin", "Sussex", "cocktail", "button" and
// "Hellraiser" are never caught. Mild words (damn, hell, crap) and lmao/wtf are allowed.

const EXPLICIT_WORDS = [
  // sexual
  'sex', 'sexy', 'sexier', 'sexiest', 'sexual', 'sexually', 'sexting', 'horny', 'nude', 'nudes', 'naked',
  'porn', 'porno', 'pornhub', 'boob', 'boobs', 'boobies', 'tits', 'titty', 'titties', 'nipple', 'nipples',
  'thicc', 'onlyfans', 'orgasm', 'erotic', 'kinky', 'kink', 'milf', 'thot', 'thots', 'slut', 'sluts',
  'slutty', 'whore', 'whores', 'hoe', 'hoes', 'penis', 'vagina', 'dildo', 'cum', 'cumming', 'booty',
  // ass / butt
  'ass', 'asses', 'asshole', 'assholes', 'badass', 'badasses', 'dumbass', 'jackass', 'smartass', 'kickass',
  'arse', 'arsehole', 'butt', 'butts', 'butthole',
  // swearing
  'fuck', 'fucks', 'fucked', 'fucker', 'fuckers', 'fucking', 'fuckin', 'motherfucker', 'motherfucking',
  'fck', 'fcking', 'fk', 'fking', 'fuk', 'fuking', 'fuq', 'effing',
  'shit', 'shits', 'shitty', 'shitting', 'bullshit', 'sht', 'shyt',
  'bitch', 'bitches', 'bitchy', 'btch', 'biatch',
  'dick', 'dicks', 'dickhead', 'cock', 'cocks', 'prick', 'pricks',
  'bastard', 'bastards', 'cunt', 'cunts', 'twat', 'wanker', 'piss', 'pissed', 'pissing',
  // slurs
  'nigga', 'niggas', 'nigger', 'niggers', 'fag', 'fags', 'faggot', 'faggots', 'retard', 'retarded', 'retards',
]
const EXPLICIT_EMOJI = ['🍆', '🍑']

const WORD_SET = new Set(EXPLICIT_WORDS)
const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '!': 'i', '@': 'a', $: 's' }

// Lowercase, disguises undone: leet characters become letters ("s3x" → "sex", "a$$" → "ass") and
// symbols inside a word are dropped ("f*ck" → "fck", "s.h.i.t" → "shit").
function normalise(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[‘’`]/g, "'")
    .replace(/[013457!@$]/g, char => LEET[char])
    .replace(/([a-z])[*._#-]+(?=[a-z])/g, '$1')
}

function hasExplicitWords(text) {
  const value = String(text || '')
  if (EXPLICIT_EMOJI.some(emoji => value.includes(emoji))) return true
  // "ass's" and "bitch's" count as their word; the apostrophe is not part of it.
  return normalise(value).split(/[^a-z]+/).some(word => word && WORD_SET.has(word))
}

// Captions may keep an explicit word when it is starred out but still readable ("f**k", "sh*t",
// "s*x"): the first and last letters stay, the rest become stars. Whole words only, so "class" and
// "button" are never touched; the explicit emoji are removed. Safe to run again on its own output.
function maskExplicitWords(text) {
  let value = String(text || '')
  for (const emoji of EXPLICIT_EMOJI) value = value.split(emoji).join('')
  return value.replace(/[A-Za-z][A-Za-z0-9$@*]*/g, token => {
    const word = normalise(token).replace(/[^a-z]/g, '')
    if (!word || !WORD_SET.has(word)) return token
    if (token.length <= 2) return `${token[0]}*`
    return `${token[0]}${'*'.repeat(token.length - 2)}${token[token.length - 1]}`
  })
}

module.exports = { hasExplicitWords, maskExplicitWords, EXPLICIT_WORDS }
