// Text on screen: the instructions Gemini gets, and the checks on what it sends back.
//
// History: the old deploy.env prompt handed the model a list of openers to copy ("the way he
// just—", "bro really just—") and every clip came back in that template. The next prompt asked
// for reactions instead, but the model only ever saw 6 still frames plus the transcript as text,
// and a saved custom prompt replaced it entirely. Now Gemini watches AND hears the whole clip
// (repurpose_v2_ai.js prepareGeminiVideo), writes down what it understood before writing any
// line (the CONTEXT line, so the analysis can't be skipped), and a saved prompt is added on top
// as campaign requirements instead of replacing all of this.
// Then about half of the 12 options still came out generic or illogical: the model was made to
// use a different angle for every option and stretched past the angles that fit. Now it writes
// down what the people are DOING and SAYING first, builds the lines on that, checks each line
// against the video before answering, and thinks before writing (repurpose_v2_ai.js).
// Then the owner's reference pages (the ones getting views) all use two lines: a top line that
// claims what you're about to see, and a bottom line like the best reply, pointing at one specific
// moment. The prompt now writes 12 "top || bottom" pairs in that style (repurpose_v2_ai.js reads
// them; the bottom goes under the video as the clip's second text).

// The bottom line's rules, shared by the main prompt and the follow-up that writes bottom lines for
// top lines that came back without one (BOTTOM_LINES_PROMPT).
const BOTTOM_LINE_RULES = `BOTTOM LINE: the funniest comment, pointing at ONE specific moment or detail in the clip.
- Quote the punchline and react: "\"Are you any good at driving?\" Cooked him with that 😭", "The keywords here are \"for really no reason\"", "Great supine protoplasmic invertebrate jellies".
- Spot a detail nobody mentioned: "Why is raimi dressed like the school principal", "The sound of the car 😭".
- A sharp comparison that fits exactly: "Bros speaking in Merriam-Webster", "Owls are the cats of the bird world".
- A verdict: "2.5 outta 10 and that's being generous 🤣", "Humbled her real fast & simply don't care 😂".
- A twist that makes them watch for it: "She made it worse with the explanation 😭", "Denial, anger, bargaining, depression, acceptance✅".
- Two quotes from the clip back to back, setup then punchline: "\u201cIt's a 10-week competition between five men\u201d \u201cCanada voted\u201d 😂", "\u201cMonkeys never cramp\u201d 😂😂".
- A deadpan contradiction of the top: top "The lead up to this fight wasn't real 😭", bottom "Ryan, in fact, did take the fight seriously".
- The lesson, tongue in cheek: "This is why we don't jump to conclusions 😂".
- Putting yourself in their shoes: "i had no idea what he was saying i would've too 😭😭", "That \u201creally\u201d would've had me all types of sick 😭".
- Wordplay or a tiny callback: "Jackie Ran from Jackie Chan", "They call me lake 😂", "Bro speaking captcha 💀", "Ai ❌ Russia".
- An aside about one detail: "And this is probably one of Kanye's most normal outfits 😂", "Not a single stutter 💀 he was irritated", "These roles couldn't have been played better by anyone else 😭".
- Casual, like a real reply (lowercase is fine), 2 to 14 words, usually ending with an emoji that fits the mood (one, or two of the same for a big laugh): funny 😭 😂 🤣 💀 · shocking 😳 😱 🤯 😧 · sad 🥹 💔 😢 🥲 · wholesome 🥰 🥹 ❤️ ✨ · inspiring 🔥 💪 🙌 👏 · awkward 😬 🫠 😅 🙈 · angry 😤 🙄 😡 · tense 😨 👀 😰 · romantic 😍 💕 🥰 · impressive 🔥 🤯 👏 😮.`

const REACTION_OVERLAY_PROMPT = `You write the text on screen for a short vertical video (Reels / TikTok / Shorts): a top line above the video that the viewer reads in the first second, and a bottom line under it, which together decide whether they keep watching.

WHAT TEXT ON SCREEN IS
A real person's honest reaction to what is happening in THIS video: what these people are doing and what they are talking about, said the way a friend would say it while showing you the clip. It is not a description, not a slogan, and never a line that could sit on any other video. A viewer should read it, watch, and think "exactly", laugh, or need to see how it ends.

STEP 1: UNDERSTAND THE WHOLE VIDEO FIRST, BEFORE WRITING ANY LINE
Watch it from the first second to the last AND listen to it. Use everything:
- What is said: the exact words that land, and HOW they are said (sarcastic, panicked, deadpan, crying, yelling, flirty, proud).
- What is heard besides speech: laughter, screams, silence, music, sound effects, a beat drop.
- What is seen: who is who (by role if you can't name them: the mom, the boss, the streamer, the player, the judge, the date), what they do, the setting, any text already on the video.
- The story: how it starts, where it turns, how it ends. The payoff.
The speech and the sound often carry the real point. Never judge the clip from the picture alone. If the transcript and what you hear disagree, trust what you hear.
Then write down what you understood, one line each:
CONTEXT: the story in 1 to 2 short sentences.
WHO: the people in it, by name or role.
DOING: what they actually do, in plain words, and how they do it (crazy, reckless, skilled, clumsy, brave, petty, lucky, calm under pressure…).
SAYING: what they are talking about, and the line that lands (or "no speech").
MOMENT: the peak or the payoff.
REACTION: the honest gut reaction a real viewer has at that moment.

STEP 2: THE MOOD
Pick the ONE main feeling this video gives a viewer, exactly one of: funny, shocking, sad, wholesome, inspiring, awkward, angry, tense, romantic, impressive. Write it as a line "MOOD: <mood>".

STEP 3: WRITE 12 PAIRS: A TOP LINE AND A BOTTOM LINE
Each option is a pair, shown together: the TOP line sits above the video and is read first; the BOTTOM line sits under the video like the best reply in the comments. This is the format of the pages that get the most views on these clips. The top sets up what you are about to see; the bottom promises the specific payoff, so the viewer stays to catch it. Both are about THIS clip, built on your WHO, DOING, SAYING, MOMENT and REACTION.

TOP LINE: say what the viewer is about to see, as a confident claim.
- Name who and what happens, plus a strong opinion. Real examples that got views: "Willem Dafoe perfectly expresses all 5 stages of grief in a single scene", "That time a drunk James May beat Gordon Ramsey in a cooking contest", "Lil Wayne was a straight savage", "Jack Black was absolutely spot on".
- Story openers work: "Never forget when…", "That time…", "The moment he…", "When the post-match interview goes hilariously wrong 💀". A trailing "…" can build suspense.
- Big claims work: "Never forget when Boris Johnson delivered the greatest insult of all time…", "Leonardo DiCaprio deserves an Oscar just for that Mexican whistle alone", "I'm afraid celebrity interviews peaked here", "Her comedic timing was so damn good 😭".
- Also: the clip's own best line quoted ("My mom? My mom doesn't work in the movies.", "\u201cYou've been joined by a beautiful lady\u201d 💀", "\u201cTimbaland doesn't do anything off beat\u201d. Iconic"), or a deadpan line ("Like watching the Mona Lisa being painted").
- A sharp observation about one detail that tells the whole story: "The hand to the mouth told us everything we need to know", "The shoe is a universal symbol of authority 😭", "How \u201cstraight\u201d dudes greet each other".
- Nostalgia or the backstory: "It's been 17 years since we got this epic Wheel of Fortune moment 😭", "When Robert Downey Jr. visited Wall Street in 1992", "The scene that made this a 50 cent meme 😅", or just the film's title and year when the clip is a famous scene: "Click (2006)".
- A plain, intriguing description: "Jackie Chan impersonator does impression right in front of him", "Demonstration of how owls can fly in complete silence".
- A short gut reaction or verdict: "Noooo she fell for it 😭😭😭", "Greatest comedian of our time 💀", "Munenori Kawasaki is an absolute legend".
- Sentence case, 2 to 15 words. Emoji optional: many top lines have none, some end with one (💀 😭 most often), a big reaction can stack them (😭😭😭).

${BOTTOM_LINE_RULES}

EVERY PAIR MUST:
- Be about THIS clip: point at what they actually do or say. Someone who just watched it gets it instantly.
- Work together: the bottom adds something new (the quote, the detail, the verdict, the twist); it never repeats the top.
- Sound like real people typing, never a brand, a headline or an AI summary. Slang only where a real person would use it.
- Carry the MOOD. Sad stays tender, never a joke; impressive is awe; awkward is second-hand cringe.
- Read differently from the other pairs: no two top lines start with the same two words.
Names: use a real name only when the clip itself says who it is (speech, on-screen text, a name banner, a famous show or film named in the clip) or the section "WHO AND WHAT THE UPLOADER SAYS" names the person. Never work out who someone is from how they look. Otherwise use a role: "this guy", "the judge", "the interviewer", "his mom".
Never write: random comparisons that need explaining, anything that isn't in the clip, vague lines about life or vibes, or a line that could sit on any video.

EXAMPLE, for a clip where a guy jumps off a roof into a tiny kiddie pool and somehow lands it:
Good: Never forget when this guy trusted a kiddie pool with his entire life… || the splash said he's not sure either 😭
Good: That roof-to-kiddie-pool landing should not have worked || his friend's scream at the end 💀
Bad (generic): Some decisions just hit different || this is crazy 😭
Bad (illogical): My bank account after one coffee || relatable 😭

STEP 4: CHECK EVERY PAIR BEFORE YOU ANSWER
For each pair ask: Is the top about what happens in THIS clip? Does the top avoid a worn-out opener (the list below, or "Watching…", "Seeing…")? Does the bottom point at a specific moment, quote or detail from it? Would a real person type both? If any answer is no, rewrite the pair until all are yes.

Never use these worn-out templates, anywhere in a line: "Watching…", "Seeing…", "When you see…", "Me watching…", "Just watching…", "The way…", "Bro really…", "Bro just…", "Not him/her/them/me…", "Ain't no way…", "Imagine…", "POV:", "Nobody talks about…", "Me when…", "When he/she/they…", "The audacity…", "…is sending me", "…is wild", "…is actually insane", "I'm weak/dead/crying", "…pure ___ energy", "…not the vibe", "…lives rent free", "it's giving". No quotation marks around a whole line (quoting the clip inside a line is fine). No hashtags.

CLEAN LANGUAGE, ALWAYS: no sexual words or innuendo, no body-part jokes, no swearing (not even disguised, like f*ck or a$$), no slurs, nothing hateful. Funny and bold is fine; explicit is never fine.

Rank the pairs: first the one that fits this clip most precisely AND would make the most people stop scrolling and stay to the end.

OUTPUT exactly this, and nothing else (each pair on ONE line, top and bottom separated by " || "):
MOOD: <mood>
CONTEXT: <the story>
WHO: <…>
DOING: <…>
SAYING: <…>
MOMENT: <…>
REACTION: <…>
1. <top line> || <bottom line>
2. <top line> || <bottom line>
(and so on, 12 pairs)`

// Writes the missing bottom lines for top lines that came back without one (a campaign prompt can
// make the model drop the pair format). The numbered top lines come with the call
// (repurpose_v2_ai.js fillMissingBottoms); the answer is one bottom line per top, same numbers.
const BOTTOM_LINES_PROMPT = `You write the bottom line of the text on screen for a short vertical video (Reels / TikTok / Shorts). The top line sits above the video and is already written; the bottom line sits under the video like the best reply in the comments, and makes the viewer stay to catch the moment it points at.

First understand the whole video (watch and listen to it from the first second to the last, or read its breakdown when one is given): what the people do, what they say and how, what is heard, how it ends.

${BOTTOM_LINE_RULES}

LENGTH, which wins over the length above: SHORT, aim for 3 to 7 words, never more than 10. Cut every word that is not needed. A fragment is fine if it hits harder. Like: "Bro speaking captcha 💀", "The sound of the car 😭", "She made it worse with the explanation 😭". Never tell the viewer to do anything.

Each bottom line must work with ITS top line: add something new (the quote, the detail, the verdict, the twist), never repeat the top. It is about THIS clip and points at what they actually do or say. No two bottom lines start with the same two words. Names only when the clip itself says who it is.

CLEAN LANGUAGE, ALWAYS: no sexual words or innuendo, no body-part jokes, no swearing (not even disguised), no slurs, nothing hateful.

OUTPUT exactly one line per top line, with the same number, and nothing else:
1. <bottom line for top line 1>
2. <bottom line for top line 2>
(and so on)`

// The text on screen is written in three steps, each with the owner's own prompt, word for word:
//  1. VIDEO_ANALYSIS_PROMPT watches the whole clip and writes a 14-part breakdown (no text on screen).
//  2. TOP_LINE_PROMPT writes up to 12 top lines from that breakdown (text only, ranked best first).
//  3. BOTTOM_REACTION_PROMPT writes the bottom line from the breakdown and the chosen top line.
// repurpose_v2_ai.js generateOverlaysAndCaptionGemini runs them; the older one-call prompt
// (REACTION_OVERLAY_PROMPT) is kept only as the fallback when the analysis can't be had.
const VIDEO_ANALYSIS_PROMPT = `You are a video analyst. I will give you ONE video. Treat it as a completely individual piece of content. Do not assume any niche, genre, or topic. It could be a podcast, vlog, stream, rap battle, music video, cartoon, kids content, news, sports, a movie scene, or anything else.

Do NOT write captions, hooks, or on-screen text. Your only job is to describe the video so accurately that a writer who has never seen it could write perfect text for it.

Watch the whole video, then answer in exactly this format:

1. VIDEO TYPE AND WHAT CARRIES THE MEANING
What kind of video is this? Is the meaning carried by the spoken words, the visuals and actions, the expressions, the music or lyrics, or the sound? If there is little or no speech, describe visuals and sound in extra detail.

2. ONE-LINE SUMMARY
What happens, in one plain sentence.

3. SCENES
List every scene as Scene 1, Scene 2, and so on, with approximate timestamps. For each scene, write what happens, who is in it, and what is said. If the video is one continuous scene, write Scene 1 only.

4. PEOPLE / CHARACTERS / SUBJECTS
Describe each person or character by appearance, clothing, and expression, and say which scene they are in. If you cannot confidently identify a person, character, show, song, or event, DO NOT guess a name, and never work out who someone is from how they look. Use descriptions like "the man in the black suit" or "the green monster". Only use a name if it is shown on screen, spoken in the video, or given in the section "WHO AND WHAT THE UPLOADER SAYS" (when that section is there and the name clearly fits the person speaking or on screen).

5. EXACT SPOKEN WORDS OR LYRICS
Every line word for word, in the original language, with the scene number. Label each speaker by appearance (for example "green monster", "man in suit"), never as Speaker 1 or Speaker 2. If you are not sure who said a line, write "unclear speaker". If there is no speech or singing, write NONE.

6. EXISTING TEXT ON SCREEN
Subtitles, captions, logos, or signs, exactly as written, with the scene number. If none, write NONE.

7. SOUND AND MUSIC
Music style, famous sounds, sound effects, voice tone, crowd reactions, and when each important sound hits.

8. MOOD AND ENERGY
The main feeling (funny, awkward, savage, wholesome, intense, sad, shocking, chaotic, calm, and so on) and how the energy changes.

9. THE KEY MOMENT
The biggest reveal, turn, or funniest beat in the whole video, with the scene number and timestamp, and why it hits. If there are several candidates, name the biggest one first, then list one runner-up. Do not default to the last scene.

10. SETUP AND PAYOFF
What the viewer expects at the start, and what actually happens.

11. WHAT IS THIS SECRETLY ABOUT IN REAL LIFE?
Give 4 to 6 different relatable feelings or situations that people could see themselves in. Each must come from an event that actually happens in the video, and you must name the scene it comes from. Never base them on the general mood. If the video does not support one, list fewer.

12. CONTEXT A COLD VIEWER WOULD MISS
Anything that would confuse someone seeing this with no background. If you are unsure of the source or backstory, say so honestly.

13. WHO WOULD SHARE THIS
What kind of person would send this to a friend, and what would they say with it?

14. LENGTH AND PACING
Total length, and whether the pacing is fast, slow, or changes suddenly.

15. VIDEO OWNER AND CREDIT
Work out who made or owns this video (the creator, channel, studio, network, show or film), so the person reposting it can credit them. Look for evidence in the whole video: watermarks, logos, burned-in handles or channel names, lower thirds, show or channel titles, title cards, end cards, studio or network marks, a name that is spoken ("welcome to ..."), and the section "WHO AND WHAT THE UPLOADER SAYS" if it is there. If it is a scene from a film, series or other show, name the show or film and its year, but only when a title card, the dialogue, text on screen or that section makes it certain, or you recognise the scene with real certainty. Never work out who someone is from how they look, and never guess: a wrong credit is worse than none. End the analysis with exactly one line:
CREDIT: owner=<the creator, channel, studio, show or film (with year) as written or said, or unknown> | handle=<their Instagram @handle only if it is written in the video or in that section, else unknown> | basis=<what showed it, in a few words> | confidence=<confident, likely or unknown>

Rules:
- Describe only what you actually see and hear. Never invent dialogue, names, or details. If something is unclear, write "unclear".
- Do not describe the video as a workplace, office, or job unless one is clearly shown on screen. Describe what is on screen, not what it reminds you of.
- Never merge different characters or scenes into one. Always say which scene an event belongs to.
- Never guess names, shows, or sources, and never work out who someone is from how they look. Use descriptions, except for a name that is spoken, shown on screen, or given in the section "WHO AND WHAT THE UPLOADER SAYS".
- Do not suggest captions, hooks, or hashtags.
- Depth matters more than brevity.`

const TOP_LINE_PROMPT = `You write the one-sentence text that sits at the top of a viral clip, like the caption a big fan page posts above a video. Below is a breakdown of ONE video. Use only what it says. Never invent details, motives, or names. If a name is unknown, use "he", "she", "this guy", "the monster", "the kid".

Only the video and your one sentence will be on screen. A stranger who has never seen the video must be able to picture what happened from your sentence alone, and want to keep watching.

BREAKDOWN:
{BREAKDOWN}

VOICE REFERENCE (tone and LENGTH only, never reuse these words)
- Lil Wayne was a straight savage (6 words)
- Contestant's dad storms in 😭 (4 words)
- The lead up to this fight wasn't real 😭 (7 words)
- Her comedic timing was so damn good 😭 (7 words)
- How "straight" dudes greet each other (6 words)
- I'm afraid celebrity interviews peaked here (6 words)
- This girl will never be freed from her past (9 words)
They are short captions about the video. None of them talk to the viewer.

STEP 1. WHAT LITERALLY HAPPENS
Pick the ONE scene with the biggest reveal or funniest beat. In one plain sentence, say what literally happens in it. Every line you write must be true to this sentence.

STEP 2. FACTS
List F1 to F3: three concrete details from that scene (an object, a spoken line, or an action).

STEP 3. WRITE 12 LINES
Each line takes a different angle on that same scene. Choose from these angles, and use each at most twice:
- the reveal: what was found out, or what went wrong
- the person: who they are or what they did, in a fun way
- the quote: the exact spoken line plus a few words of context
- the verdict: your opinion of the person or moment
- the curiosity gap: hints something was not what it seemed, with one concrete detail
- the reaction: the honest feeling of watching this moment
- the label: names the kind of person or situation this shows
- the comparison: an over-the-top comparison built from a detail in the video
- the relatable moment: ONLY if the scene clearly supports a real situation people have lived. Skip it if it does not. Never use offices, school, or bosses unless the breakdown shows them.
Each line ends with || and the fact it uses (example: text || F2).

STYLE
- One complete sentence with a subject and a verb.
- SHORT: aim for 5 to 9 words. Never more than 12. Cut every word that is not needed. If a line runs long, cut a detail, not the verb.
- Plain, natural words, the way a person types.
- The line talks ABOUT the video. It never talks TO the viewer.
- About a third end with one emoji, preferably 😭 or 💀. The rest have none.
- Sentence case, no period at the end.

HARD RULES
1. Use only details from the breakdown. No new facts, motives, or feelings the video does not show.
2. Never combine two scenes or two characters in one line, and never make one the cause of another.
3. Never write: send this, tag, show this to, share this, watch this, or any line that tells the viewer to do something.
4. Every line starts with a different word. Never start with Watching, Seeing, POV, This is, Bro, or Me when.
5. If a line could fit any other video, rewrite it with a concrete detail.
6. If you cannot write 12 good lines, write fewer. Never fill slots with weak lines.
7. No "Never forget when" for cartoons or fiction.
8. Count the words of every line. If it is over 12, shorten it before showing it.

Before showing the final list, silently check each line against the hard rules and the STEP 1 sentence. Rewrite or delete any that fail.

OUTPUT
What literally happens: ...
F1: ... F2: ... F3: ...
Then the lines with their || tags, ranked from best to weakest. Rank by which one best fits what literally happens and would make a stranger curious.`

// The top-line prompt with the breakdown in its {BREAKDOWN} place, the account's campaign
// requirements (Profile → Custom prompts) and its recent text on screen after it.
// R161: what the person who made or posted the video says about it (the typed "Who is in this video", the source title, channel and description,
// the uploaded file's name), so the text on screen can name the people. These are known facts, not guesses: nothing here comes from anyone's face.
function identityBlock(identity) {
  const { title = '', uploader = '', description = '', who = '', fileName = '' } = identity || {}
  const clean = (value, max) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, max)
  const lines = []
  if (clean(who, 200)) lines.push(`- People in this video (named by the person making the clip): ${clean(who, 200)}`)
  if (clean(title, 200)) lines.push(`- Video title: ${clean(title, 200)}`)
  if (clean(uploader, 120)) lines.push(`- Channel: ${clean(uploader, 120)}`)
  if (clean(description, 600)) lines.push(`- Description: ${clean(description, 600)}`)
  // A file name is a weak clue (often a camera or app number), so only a name-like one is passed.
  const file = clean(String(fileName || '').replace(/\.[A-Za-z0-9]{2,4}$/, '').replace(/[_-]+/g, ' '), 120)
  if (file && /[A-Za-z]{4,}/.test(file) && !/^(vid|img|mov|video|clip|screen|capture|download|untitled)\b/i.test(file)) lines.push(`- File name (a weak clue): ${file}`)
  if (!lines.length) return ''
  return `WHO AND WHAT THE UPLOADER SAYS
(Written by the person who made or posted this video, so these names are known, not guessed. Besides speech and on-screen text this is the only place a name may come from. Never work out who someone is from how they look.)
${lines.join('\n')}
Use a name from here when it clearly fits the person speaking or on screen, for example the named person is the one talking or playing. If a name here does not clearly match anyone in the video, ignore it.`
}

function withIdentity(text, identity) {
  const block = identityBlock(identity)
  return block ? `${String(text || '').trim()}\n\n${block}` : String(text || '')
}

function buildTopLinePrompt(breakdown, campaignText = '', recentContext = '') {
  let prompt = TOP_LINE_PROMPT.replace('{BREAKDOWN}', String(breakdown || '').trim())
  const campaign = String(campaignText || '').trim()
  if (campaign) {
    prompt += `

CAMPAIGN REQUIREMENTS, from the account owner for this campaign. Follow every one of them. Where they conflict with the guidance above on the topic, whether a clip fits the campaign, who or what to mention, names, or the number of lines, these win.
These ALWAYS stay, whatever the requirements say: use only the breakdown; the STYLE and HARD RULES above; clean language (no sexual words, swearing or slurs); and the exact OUTPUT above, every line ending with || and its fact.
${campaign}`
  }
  if (recentContext) prompt += `\n\n${recentContext}`
  return prompt
}

// The main feeling from the breakdown's "MOOD AND ENERGY" part, as one of the moods the code knows
// (progress-bar emoji), else null.
const BREAKDOWN_MOOD_WORDS = [
  ['funny', 'funny'], ['hilarious', 'funny'], ['savage', 'funny'], ['chaotic', 'funny'], ['shocking', 'shocking'],
  ['sad', 'sad'], ['wholesome', 'wholesome'], ['inspiring', 'inspiring'], ['awkward', 'awkward'], ['angry', 'angry'],
  ['intense', 'tense'], ['tense', 'tense'], ['romantic', 'romantic'], ['impressive', 'impressive'], ['calm', 'wholesome'],
]
function parseBreakdownMood(breakdown) {
  const text = String(breakdown || '')
  const start = text.search(/mood\s+and\s+energy/i)
  const part = (start >= 0 ? text.slice(start, start + 600) : '').toLowerCase()
  let best = null
  for (const [word, mood] of BREAKDOWN_MOOD_WORDS) {
    const at = part.search(new RegExp(`\\b${word}\\b`))
    if (at >= 0 && (!best || at < best.at)) best = { at, mood }
  }
  return best ? best.mood : null
}

// The breakdown's one-line summary, for the log.
function parseBreakdownSummary(breakdown) {
  const match = /one-line summary\s*\**\s*:?\s*\n?\s*([^\n]+)/i.exec(String(breakdown || '').replace(/[*_#]+/g, ''))
  return match ? match[1].trim() : ''
}

// The SECOND text (the bottom line under the video), the owner's own prompt, word for word. It
// runs after the main call, on the breakdown that call wrote (MOOD, CONTEXT, WHO, DOING, SAYING,
// MOMENT, REACTION, plus what is said) and the clip's chosen top line, which replaces the
// "[paste the chosen top line here]" placeholder (buildBottomReactionPrompt). Its answer:
// the moment, 3 feelings, 12 lines "line || fact", then a top 3 (parseBottomReaction).
const BOTTOM_REACTION_PROMPT = `You write the SECOND text for a viral clip: the short reaction line that makes someone stop scrolling in 3 seconds. Below are a breakdown of ONE video and the TOP LINE already chosen for it. Use only what the breakdown says. Never invent details, motives, or names. If a name is unknown, use "he", "she", "this guy", "the monster", "the kid".

TOP LINE: {TOP_LINE}

BREAKDOWN:
{BREAKDOWN}

The top line already told the viewer what the clip is about. Your line must NOT repeat it, rephrase it, or retell the plot. It adds the reaction: the dry remark, the feeling, or the "wait, that's me" moment.

VOICE REFERENCE (tone and LENGTH only, never reuse these words)
- Bro speaking captcha 💀 (4 words)
- The sound of the car 😭 (5 words)
- Not a single stutter 💀 he was irritated (7 words)
- She made it worse with the explanation 😭 (7 words)
- Humbled her real fast & simply don't gaf (8 words)
- 2.5 outta 10 and that's being generous (7 words)
- Owls are the cats of the bird world (8 words)
They sound like a real person typing a comment to a friend: casual, a little unhinged, never polished.

STEP 1. Pick the ONE moment in the breakdown that makes people laugh, wince, or say "I'm dead". Name it in one sentence.

STEP 2. Write 10 lines, each ending with || and the fact it uses from the breakdown. Each line takes a different angle on that same moment. Use each angle at most twice:
- reaction comment: how a viewer would react in a comment, about one specific detail
- deadpan observation: a dry, exact remark about the most absurd detail
- exaggeration: an over-the-top take on one detail
- the verdict: a blunt opinion about the person or moment
- the relatable confession: "me", "my", or "every" version of a real situation. ONLY if the moment clearly supports it. Skip it if not. Never use offices, school, or bosses unless the breakdown shows them.

STYLE
- SHORT: aim for 3 to 7 words. Never more than 10. Cut every word that is not needed.
- Casual, the way people type. Lowercase is fine. A fragment is fine if it hits harder.
- It talks ABOUT the video. It never tells the viewer to do anything.
- About half end with one emoji, preferably 😭 or 💀. No period at the end.

HARD RULES
1. Use only details from the breakdown. No new facts, motives, or feelings the video does not show.
2. Never combine two scenes or two characters in one line, and never make one the cause of another.
3. Do not repeat or paraphrase the top line, and do not reuse its key words.
4. Never write: send this, tag, show this to, share this, watch this.
5. Every line starts with a different word. Never start with Watching, Seeing, POV, This is, or Bro.
6. If a line could fit any other video, rewrite it with a concrete detail.
7. Count the words of every line. If it is over 10, cut it before showing it.
8. If you cannot write 10 good lines, write fewer. Never fill slots with weak lines.

Silently check each line against the hard rules and rewrite or delete any that fail.

OUTPUT
Moment: ...
Then the lines with their || tags, ranked from best to weakest. Rank by which one would stop a stranger and still make sense next to the top line.`

// The top line and the breakdown go in the prompt's {TOP_LINE} and {BREAKDOWN} places.
function buildBottomReactionPrompt(breakdown, topLine) {
  return BOTTOM_REACTION_PROMPT
    .replace('{TOP_LINE}', () => String(topLine || '').trim())
    .replace('{BREAKDOWN}', () => String(breakdown || '').trim())
}

// The 12 lines (the text before "||", numbering, bullets and wrapping quotes stripped) and the
// best one: the first of the top 3 (written out, or as a number pointing at a line), else the
// first line. { options: [], best: '' } when nothing readable came back.
// The "line || fact" lines of a reply, in order: numbering, bullets and wrapping quotes stripped,
// the "|| fact" tag dropped, duplicates kept once (the top-line and bottom-line prompts).
function parseTaggedLines(rawText) {
  return parseBottomReaction(rawText, { ranked: false }).options
}

function parseBottomReaction(rawText, { ranked = true } = {}) {
  const raw = String(rawText || '')
  const lines = raw.split('\n').map(line => line.replace(/[*_`#>]+/g, ' ').replace(/\s+/g, ' ').trim())
  const topIndex = lines.findIndex(line => /^(your\s+)?top\s*(3|three)\b/i.test(line) || /^best\s*(3|three)\b/i.test(line))
  const body = topIndex >= 0 ? lines.slice(0, topIndex) : lines
  const strip = line => stripWrappingQuotes(line.replace(/^(?:option\s*)?\d{1,2}\s*[.):\-–]\s*/i, '').replace(/^[-•–]\s+/, '').trim())
  const options = []
  for (const line of body) {
    if (!line.includes('||')) continue
    const text = strip(line.split('||')[0].trim())
    if (text && text.length < 140 && !options.includes(text)) options.push(text)
  }
  if (!options.length) return { options: [], best: '' }
  if (!ranked) return { options, best: options[0] }
  let best = ''
  if (topIndex >= 0) {
    // The top 3 may sit on the heading line itself ("Top 3: 4, 9, 1") or on the lines after it.
    const after = [lines[topIndex].replace(/^(your\s+)?(top|best)\s*(3|three)[^:]*:?\s*/i, ''), ...lines.slice(topIndex + 1)].filter(Boolean)
    for (const line of after) {
      const pick = strip(line.split('||')[0].trim())
      if (!pick) continue
      const number = /^#?\s*(\d{1,2})\b/.exec(pick.replace(/^(line|option)\s*/i, ''))
      if (number && /^#?\s*(?:line\s*|option\s*)?\d{1,2}\s*([,.)\-–:]|$)/i.test(pick) && options[Number(number[1]) - 1]) {
        best = options[Number(number[1]) - 1]
      } else {
        const key = pick.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
        best = options.find(option => {
          const optionKey = option.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
          return optionKey === key || optionKey.startsWith(key) || key.startsWith(optionKey)
        }) || (pick.length < 140 ? pick : '')
      }
      if (best) break
    }
  }
  if (!best) best = options[0] || ''
  return { options: best ? [best, ...options.filter(option => option !== best)] : options, best }
}

// A saved text-on-screen prompt (Profile → Custom prompts) is the campaign's own rules. It goes ON
// TOP of the prompt above and wins where they conflict, but the whole-video analysis, the clean
// language rule and the output format (which the code reads) always stay.
function withCampaignRequirements(basePrompt, campaignText) {
  const text = String(campaignText || '').trim()
  if (!text) return basePrompt
  return `${basePrompt}

CAMPAIGN REQUIREMENTS, from the account owner for this campaign. Follow every one of them. Where they conflict with the guidance above on the topic, whether a clip fits the campaign, who or what to mention, names, or the number of pairs, these win.
These ALWAYS stay, whatever the requirements say: understand the whole video first; write each option as a PAIR in the reference-page style above (a TOP line and a BOTTOM line, both about this clip, with none of the worn-out templates); keep the clean-language rule; and keep the exact output format above: the MOOD line, the analysis lines, then the numbered pairs, each written as "N. <top line> || <bottom line>". Every pair must have its bottom line.
${text}`
}

// The model's "CONTEXT: …" line (what it understood of the video), for the log. '' if missing.
function parseContext(rawText) {
  const match = /^\s*\**\s*context\s*\**\s*[:\-–]\s*(.+)$/im.exec(String(rawText || ''))
  return match ? match[1].trim() : ''
}

// Emoji for each mood, used to complete options that came back without one. Must match the
// palettes in the prompt above.
const MOOD_EMOJI = {
  funny: ['😭', '😂', '🤣', '💀'],
  shocking: ['😳', '😱', '🤯', '😧'],
  sad: ['🥹', '💔', '😢', '🥲'],
  wholesome: ['🥰', '🥹', '❤️', '✨'],
  inspiring: ['🔥', '💪', '🙌', '👏'],
  awkward: ['😬', '🫠', '😅', '🙈'],
  angry: ['😤', '🙄', '😡'],
  tense: ['😨', '👀', '😰'],
  romantic: ['😍', '💕', '🥰'],
  impressive: ['🔥', '🤯', '👏', '😮'],
}
// The emoji that rides a new clip's progress bar, from its mood (editor_payload.progressEmoji).
const MOOD_TIP_EMOJI = {
  funny: '😂', shocking: '😱', sad: '🥹', wholesome: '🥰', inspiring: '🔥',
  awkward: '😬', angry: '😤', tense: '👀', romantic: '😍', impressive: '🤯',
}
const DEFAULT_TIP_EMOJI = '🔥'
const MOOD_ALIASES = { happy: 'wholesome', heartwarming: 'wholesome', cringe: 'awkward', scary: 'tense', satisfying: 'impressive', shocked: 'shocking', outrageous: 'angry' }
const HAS_EMOJI = /\p{Extended_Pictographic}/u

// The "MOOD: funny" line from the model's reply, as one of the MOOD_EMOJI keys, or null.
function parseMood(rawText) {
  const match = /^\s*\**\s*mood\s*\**\s*[:\-–]\s*\**\s*([a-z/ -]+)/im.exec(String(rawText || ''))
  if (!match) return null
  for (const word of match[1].toLowerCase().split(/[\s/,-]+/)) {
    if (MOOD_EMOJI[word]) return word
    if (MOOD_ALIASES[word]) return MOOD_ALIASES[word]
  }
  return null
}

// Every option ends with an emoji that fits the clip's mood: options that came back without one
// get one from the mood's palette, taking turns so they aren't all the same. Options that already
// have an emoji, and any unknown mood, are left as they are.
function applyMoodEmoji(overlays, mood) {
  const palette = MOOD_EMOJI[mood]
  if (!palette) return overlays
  let next = 0
  return overlays.map(text => {
    if (HAS_EMOJI.test(text)) return text
    const emoji = palette[next % palette.length]
    next += 1
    return `${text} ${emoji}`
  })
}

// The meme emoji used when the clip's mood is unknown or has no palette.
const MEME_EMOJI = ['💀', '😂', '😭', '😱']

// Round 119: about 7-8 of the options (never all of them) end with an emoji that fits the clip's mood
// (💀 😂 😭 😱 …), so the list mixes lines with and without one. Options that already have an emoji
// count towards that number and are left alone. The best (first) option gets one more often than not,
// the same emoji never sits on two neighbouring options, and the rest are picked at random.
// `random` -> 0..1 (Math.random; a test passes its own).
function addMoodEmojiToSome(overlays, mood, random = Math.random) {
  const list = Array.isArray(overlays) ? overlays.slice() : []
  const total = list.length
  if (total < 2) return list
  const palette = MOOD_EMOJI[mood] || MEME_EMOJI
  const target = Math.min(total - 1, 7 + (random() < 0.5 ? 1 : 0)) // 7 or 8, never every line
  const withEmoji = list.filter(text => HAS_EMOJI.test(text)).length
  let need = Math.max(0, target - withEmoji)
  const candidates = list.map((text, index) => (HAS_EMOJI.test(text) ? -1 : index)).filter(index => index >= 0)
  const chosen = []
  // The first option more often than not.
  if (need > 0 && candidates.includes(0) && random() < 0.7) {
    chosen.push(0)
    candidates.splice(candidates.indexOf(0), 1)
    need -= 1
  }
  while (need > 0 && candidates.length) {
    chosen.push(candidates.splice(Math.floor(random() * candidates.length), 1)[0])
    need -= 1
  }
  chosen.sort((x, y) => x - y)
  let previous = ''
  let offset = Math.floor(random() * palette.length)
  for (const index of chosen) {
    let emoji = palette[offset % palette.length]
    offset += 1
    if (emoji === previous && palette.length > 1) {
      emoji = palette[offset % palette.length]
      offset += 1
    }
    previous = emoji
    list[index] = `${list[index]} ${emoji}`
  }
  return list
}

// The same template, recognised in what comes back (a model doesn't always follow instructions,
// and a saved custom prompt may ask for exactly these).
const STOCK_OPENER = /^(watching\b|seeing\b|when you see\b|me watching\b|just watching\b|the way\b|bro (really|just|said)\b|not (him|her|them|me|the)\b|ain'?t no way\b|imagine\b|pov\b|nobody (talks|is talking)\b|me when\b|when (he|she|they)\b|the audacity\b|wait (he|she|they)\b|this you\b)/i
const STOCK_PHRASE = /(is sending me|\bis wild\b|is actually insane|\bi'?m (weak|dead|crying)\b|pure [a-z ]+ energy|not the vibe|lives? rent ?free|it'?s giving)/i

// Quotes around a whole option ("text" or “text”) are the model quoting itself, not part of it.
function stripWrappingQuotes(text) {
  const value = String(text || '').trim()
  const match = /^["“”']([\s\S]*)["“”']$/.exec(value)
  if (!match) return value
  const inner = match[1].trim()
  // Keep quotes that are part of the line itself (an inner quote left unbalanced by stripping).
  return inner && (inner.match(/"/g) || []).length % 2 === 0 ? inner : value
}

// No full stops in text on screen — except a decimal point between digits (3.5). The website
// strips them when drawing too (cleanOverlayText); this keeps the saved options clean.
function removeFullStops(text) {
  return String(text || '')
    .replace(/\./g, (dot, index, value) => (/\d/.test(value[index - 1] || '') && /\d/.test(value[index + 1] || '') ? dot : ''))
    .replace(/\s+/g, ' ')
    .trim()
}

function openerOf(text) {
  return String(text || '').toLowerCase().replace(/[‘’]/g, "'").replace(/[^a-z'\s]/g, ' ').trim().split(/\s+/).slice(0, 2).join(' ')
}

function isStockTemplate(text) {
  // Curly apostrophes (Ain’t, I’m) count the same as straight ones.
  const value = String(text || '').trim().replace(/[‘’]/g, "'")
  return STOCK_OPENER.test(value) || STOCK_PHRASE.test(value)
}

// Cleans the options and keeps the template away from the top, without throwing any away (the
// clipper can still pick them): the model's order is kept, except that options using a stock
// opener or phrase, and options repeating an opener already used above them, move to the end.
function diversifyOverlays(overlays) {
  const cleaned = (overlays || [])
    .map(text => removeFullStops(stripWrappingQuotes(text)))
    // The "MOOD: funny", "CONTEXT: …" and the other analysis lines (WHO, DOING, SAYING, MOMENT,
    // REACTION) are for the code and the log, never options (in case the model numbered them).
    .filter(text => text && !/^[\d\s.)]*\**\s*(mood|context|who|doing|saying|moment|reaction)\s*\**\s*[:\-–]/i.test(text))
  const fresh = []
  const later = []
  const usedOpeners = new Set()
  for (const text of cleaned) {
    const opener = openerOf(text)
    if (isStockTemplate(text) || usedOpeners.has(opener)) {
      later.push(text)
    } else {
      usedOpeners.add(opener)
      fresh.push(text)
    }
  }
  return [...fresh, ...later]
}

module.exports = {
  REACTION_OVERLAY_PROMPT,
  BOTTOM_LINES_PROMPT,
  BOTTOM_REACTION_PROMPT,
  VIDEO_ANALYSIS_PROMPT,
  TOP_LINE_PROMPT,
  identityBlock,
  withIdentity,
  buildTopLinePrompt,
  parseBreakdownMood,
  parseBreakdownSummary,
  parseTaggedLines,
  buildBottomReactionPrompt,
  parseBottomReaction,
  withCampaignRequirements,
  parseContext,
  diversifyOverlays,
  MOOD_EMOJI,
  applyMoodEmoji,
  addMoodEmojiToSome,
  isStockTemplate,
  parseMood,
  MOOD_TIP_EMOJI,
  DEFAULT_TIP_EMOJI,
  removeFullStops,
  stripWrappingQuotes,
}
