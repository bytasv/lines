import type { ReactNode } from 'react';
import { IconDeviceMobile, IconDownload, IconFolderOpen, IconLink, IconShare2, type Icon } from '@tabler/icons-react';
import type { ModelProvider } from '@lines/shared';

/*
 * Every text of the landing page, once, for the page a computer shows and the one a phone does.
 * What it may say about privacy, and what it must never say, is in
 * docs/codebase/features/landing-page.md: read it before changing a word of DATA.
 */

export const REPO = 'https://github.com/bytasv/lines';
const PRIVACY = `${REPO}/blob/main/PRIVACY.md`;
const SELF_HOSTING = `${REPO}/blob/main/deploy/README.md#self-hosting`;
export const README = `${REPO}#readme`;

export const LINKS = { how: 'How it works', features: 'Features', data: 'Your data', compare: 'Compare', start: 'Get started' };
/** A part of the page the header links to, by its id. */
export type Part = keyof typeof LINKS;

export const HERO = {
  title: 'One chat runs all your agents.',
  text: 'Tell Lines what you need. It starts your coding agents on your own machine, sorts things out between them, and tells you when one needs you.',
  facts: ['Free and open source.', 'Your own machine, your own accounts.'],
};

// --- the agents ------------------------------------------------------------------------

export interface Agent {
  name: string;
  /** Works today, and has its mark in the app (ProviderMark). */
  provider?: ModelProvider;
}

/** The ones Lines runs today. One that starts to work moves up here from the list below, and nowhere else. */
export const NOW: Required<Agent>[] = [
  { name: 'Claude Code', provider: 'anthropic' },
  { name: 'Codex', provider: 'openai' },
  { name: 'Antigravity', provider: 'antigravity' },
];

/**
 * The ones to come: each is a promise made in public. All of them speak the Agent Client Protocol
 * (agentclientprotocol.com). By name only: none of their makers' rules clearly lets a product show a
 * mark for something it does not do yet (read 27 December 2026).
 */
export const NEXT: Agent[] = ['Mistral Vibe', 'OpenCode', 'Copilot CLI', 'Cursor', 'Qwen Code'].map((name) => ({ name }));

// --- the story ---------------------------------------------------------------------------

export interface Beat {
  time: string;
  place: string;
  title: string;
  text: string;
}

/** The day as a computer tells it. */
export const DAY: Beat[] = [
  {
    time: '09:12',
    place: 'At your desk',
    title: 'Ask once.',
    text: 'Say what you need, typed or out loud. Lines starts a session for each job, in the project it belongs to.',
  },
  {
    time: '09:13',
    place: 'At your desk',
    title: 'Three jobs, one conversation.',
    text: 'A new feature, a redesign and the database under both. They get on with it by themselves, and you only hear from Lines.',
  },
  {
    time: '09:21',
    place: 'Still at your desk',
    title: 'It draws before it builds.',
    text: 'Three directions on a Kubi canvas, made of your project’s own components and styles. Pixel perfect, not a sketch.',
  },
  {
    time: '09:26',
    place: 'Still at your desk',
    title: 'Then you click through it.',
    text: 'Preview plays it like the finished page, and what you see is what gets built. This one is live: click anything.',
  },
  {
    time: '09:48',
    place: 'Still at your desk',
    title: 'Two sessions, one file.',
    text: 'Both need the same form. Lines reads what each is doing, decides who finishes it and tells the other to leave it alone.',
  },
  {
    time: '09:52',
    place: 'Time to go',
    title: 'One plan for all three.',
    text: 'Ask for the safest order. Lines works it out, tells each session when it is its turn and waits in between.',
  },
  {
    time: '10:10',
    place: 'On the train',
    title: 'Leave. Lines comes along.',
    text: 'Ask out loud what needs you. The one thing only you can allow is right there.',
  },
  {
    time: '10:45',
    place: 'Back at your desk',
    title: 'All three are in.',
    text: 'The database, the feature on top of it and the design, exactly as you clicked through it. All from one sentence.',
  },
];

/** And as a phone does: one thing on screen at a time, so in fewer beats and shorter words. */
export const POCKET_DAY: Beat[] = [
  DAY[0],
  { ...DAY[1], text: 'They get on with it by themselves, and you only hear from Lines.' },
  {
    ...DAY[2],
    text: 'Three directions, made of your project’s own components and styles. Pixel perfect, not a sketch. Swipe through them.',
  },
  { ...DAY[3], title: 'Then you try it.', text: 'What you see is what gets built. This one is live: tap anything.' },
  { ...DAY[4], text: 'Lines reads what each is doing, decides who finishes it, and puts all three in the safest order.' },
  DAY[6],
  { ...DAY[7], text: 'The database, the feature on top of it and the design, exactly as you tapped through it.' },
];

export const SCROLL_HINT = 'Scroll to ask for three things at once';

// --- what else there is --------------------------------------------------------------------

/** Each has a drawing of its own (ART, in SectionsWide.tsx and SectionsNarrow.tsx). */
export interface Feature {
  id: string;
  /** Columns of twelve on a wide page. */
  span: number;
  title: string;
  text: ReactNode;
}

export const GROUPS: { title: string; text: string; features: Feature[] }[] = [
  {
    title: 'You don’t have to watch',
    text: 'Agents get on with it by themselves. Lines tells you when something is yours to decide, and takes the answer wherever you are.',
    features: [
      {
        id: 'inbox',
        span: 7,
        title: 'One list of what needs you',
        text: 'Every session that waits for you, from every machine you have connected. Allow, answer or reply right there.',
      },
      {
        id: 'push',
        span: 5,
        title: 'A tap on the shoulder',
        text: 'Your phone tells you when there is a question, a plan or a finished job.',
      },
      {
        id: 'goal',
        span: 5,
        title: 'It keeps going until it’s right',
        text: 'Give a session a goal. Lines checks it after every turn and sends the agent back until it is met or its turns run out.',
      },
      {
        id: 'voice',
        span: 7,
        title: 'Just say it',
        text: 'Talk to a session while you walk, and hear it answer. Your own machine turns your voice into text.',
      },
    ],
  },
  {
    title: 'Every agent, your way of working',
    text: 'Each on your own account, all in one place. Pick one per session or per step, or change your mind halfway.',
    features: [
      {
        id: 'agents',
        span: 12,
        title: 'Agents change, your desk stays',
        text: (
          <>
            Claude Code, Codex and Antigravity work today, and more are on the way. Whichever you use, your chat, your
            steps and your phone stay the same. Missing yours?{' '}
            <a href={`${REPO}/issues`} target="_blank" rel="noreferrer">
              Ask for it on GitHub
            </a>
          </>
        ),
      },
      {
        id: 'steps',
        span: 7,
        title: 'Your steps, every time',
        text: 'Save how you work as a workflow. Each step has its own agent and model, and it stops where you want to have a look.',
      },
      {
        id: 'switch',
        span: 5,
        title: 'Switch agents, keep the thread',
        text: 'Move a session from one agent to another. A summary and your latest messages go with it.',
      },
      {
        id: 'branch',
        span: 4,
        title: 'A branch for each',
        text: 'Give a session its own worktree, and agents stay out of each other’s way.',
      },
      {
        id: 'rewind',
        span: 4,
        title: 'Change your mind',
        text: 'Go back to any prompt, put it better and send it again.',
      },
      {
        id: 'usage',
        span: 4,
        title: 'Know where you stand',
        text: 'What is left of your plans, and how full a session’s context is.',
      },
    ],
  },
  {
    title: 'What you see is what you ship',
    text: 'See it first, say what is off, then let it build. Your app’s code stays as it is until you say so.',
    features: [
      {
        id: 'same',
        span: 12,
        title: 'Pixel perfect',
        text: 'Preview runs your app’s own components and styles, so what you approve is what you get. Drag the line: it is the same page on both sides.',
      },
      {
        id: 'notes',
        span: 7,
        title: 'Point at what’s wrong',
        text: 'Pin notes to a design on the Kubi canvas, right where something is off, and send them together.',
      },
      {
        id: 'plan',
        span: 5,
        title: 'Mark up the plan',
        text: 'Select any line of it and say what should change, before a single file does.',
      },
    ],
  },
  {
    title: 'Carry on from anywhere',
    text: 'Your computer does the work, and Lines keeps it awake until it is done. Everything else is a window on it.',
    features: [
      {
        id: 'devices',
        span: 7,
        title: 'The same desk on every screen',
        text: 'Your tabs are the same on your computer, on your phone and in any browser. Leave one, pick up on the next.',
      },
      {
        id: 'tunnel',
        span: 5,
        title: 'Works in a tunnel',
        text: 'No signal? What you write waits on your phone, and goes out once you are back.',
      },
    ],
  },
];

/** Each has a picture made of the app's own parts (.kubi/landing). */
export const SMALL = {
  title: 'And the small things',
  text: 'The kind you notice once you go back.',
  things: [
    {
      id: 'start',
      title: 'Start from the ticket, not a blank page',
      text: 'Connect Linear, Figma, GitHub or any other MCP server once. Every new session then offers the next thing to do in each.',
      picture: 'What a new session offers for Linear, Figma, GitHub, Sentry, Supabase and Notion, and the message one click writes.',
    },
    {
      id: 'tangent',
      title: 'Go off on a tangent',
      text: 'Bring up something unrelated, and the agent offers it a session of its own. You keep your thread, and the other thing still gets done.',
      picture: 'A chat about a digest in which a blurry favicon comes up, and the session that now sharpens it.',
    },
    {
      id: 'keep',
      title: 'Keep what worked',
      text: 'A job went well? Ask the agent to save how it was done. It becomes a workflow you can start from next time.',
      picture: 'The workflow “Fix a bug”, saved from a chat, among the ways to start the next session.',
    },
    {
      id: 'pick',
      title: 'Choose a design on the bus',
      text: 'Designs reach your phone as pictures. Swipe through them, zoom in and pick one, and your computer carries on from there.',
      picture: 'Three designs in a chat on a phone, and one of them full screen with a button to use it.',
    },
    {
      id: 'team',
      title: 'One chat, one canvas, the whole team',
      text: 'Ines points at the design, Lea writes the next message, and the agent gets on with it. You decide who watches, who writes and who can do it all.',
      picture: 'A design with the pointers of three people on it, and their messages in the chat beside it.',
    },
  ],
};

// --- where your data goes --------------------------------------------------------------------

/** As PRIVACY.md has it, in its order. */
export const DATA = {
  title: 'The agent runs on your machine',
  text: 'With your files, your terminal and your git. This is what leaves it, and where it goes.',
  machine: 'Your machine',
  stays: { label: 'Stays on it', what: ['Your repos', 'Full transcripts', 'Claude, OpenAI and Google sign-ins'] },
  goes: [
    { to: 'Your agent’s maker', what: 'Anthropic, OpenAI or Google. Your prompts and the code the agent reads, under your own account.' },
    {
      to: 'Your phone, your browsers, your guests',
      what: 'Live, end-to-end encrypted. Our relay sees which device connects, when and how much.',
      sealed: true,
    },
    { to: 'Lines storage', what: 'The session list, workflows, memory and what is in Assets, in plaintext, so every device has them. You can host it yourself.' },
    { to: 'Kubi, once you design', what: 'Your designs, your name and email, component names and how they look, and repo details like its path and branch.' },
  ],
  links: [
    ['Read PRIVACY.md', PRIVACY],
    ['Host it yourself', SELF_HOSTING],
    ['View the source, AGPL-3.0', REPO],
  ],
};

// --- compared ----------------------------------------------------------------------------------

/**
 * By what happens in an ordinary week, not by feature: the makers' apps have most of those too, and more
 * every month. What they cannot do is run each other. Read in their docs on 27 December 2026
 * (code.claude.com and learn.chatgpt.com), and to be read again before each release of this page.
 */
export const COMPARE = {
  title: 'Not sure which way to go?',
  text: 'Three ways to run coding agents, and how an ordinary week feels in each.',
  /** On a phone, one of the others at a time. */
  pick: 'Pick what you use now, and see how an ordinary week feels next to Lines.',
  ways: [
    { id: 'terminals', name: 'Terminals', feel: 'Every agent, a tab each. All of it works, and you are the glue.' },
    { id: 'walled', name: 'One maker’s app', feel: 'Claude’s or ChatGPT’s own. Polished, if one maker is enough.' },
    { id: 'together', name: 'Lines', feel: 'The same agents, on the plans you already have, in one calm place.' },
  ],
  /** Every one of them fits on one line. */
  week: [
    ['Several jobs at once', 'You keep track of the tabs', 'Side by side, all by one agent', 'One chat follows every agent'],
    ['Hitting your limit', 'Open another tool, catch it up', 'Wait, or pay for more', 'Another agent carries on'],
    ['A better model elsewhere', 'One more tool to learn', 'Change apps, move your setup', 'Pick it for your next session'],
    ['A second opinion', 'Copy, paste, explain', 'From the same maker', 'One agent builds, another reviews'],
    ['A new screen', 'Describe it and hope', 'Depends on the maker', 'Preview it, and get exactly that'],
    ['Away from your desk', 'It waits until you are back', 'On your phone, for that agent', 'On your phone, for every agent'],
    ['Right for you if', 'You do one thing at a time', 'You only ever need one maker', 'You want the best agent for each job'],
  ],
  free: {
    title: 'Trying Lines costs nothing',
    text: 'If you already use Claude Code, Codex or Antigravity, you have all it needs. Lines is free and open source, it runs beside whatever you use now, and nothing has to move.',
  },
};

// --- where it is made ---------------------------------------------------------------------------

/** Where Lines is made, and nothing more: never that data is kept in the EU, or stays there (PRIVACY.md). */
export const MADE = {
  /** Its part of the page, which the badge at the top links to. */
  id: 'made' as const,
  title: 'Made in the EU',
  text: 'Lines is made in the European Union, in the open. What it is made of is yours to read, run and change.',
  facts: ['Open source, AGPL-3.0', 'Can be self-hosted', 'Agents run on your own machine'],
};

// --- how to start --------------------------------------------------------------------------------

type StartStep = [icon: Icon, title: string, text: string];
const THERE: StartStep[] = [
  // It brings none of them with it (server/src/claudeCli.ts, codexCli.ts, antigravityCli.ts), and that has to be said before the download.
  [IconLink, 'Sign in and connect', 'Confirm the code it shows, then sign in to the agents you use. It runs the Claude Code, Codex or Antigravity CLI you have installed.'],
  [IconFolderOpen, 'Open a project', 'Pick a folder on your Mac. That is where your agents get to work.'],
];

export const START = {
  text: (
    <>
      On Windows or Linux,{' '}
      <a href={README} target="_blank" rel="noreferrer">
        run Lines from source
      </a>{' '}
      and pair that machine the same way.
    </>
  ),
  computer: {
    title: 'Three steps, then ask',
    steps: [[IconDownload, 'Download Lines', 'A menu-bar app for your Mac. Apple silicon, notarized by Apple.'], ...THERE] as StartStep[],
  },
  /** Whoever reads it on a phone has to get to a computer first, and has one more thing to do on the phone itself. */
  phone: {
    title: 'Three steps there, one here',
    steps: [
      [IconShare2, 'Send it to your Mac', 'Open this page there and download Lines. Apple silicon, notarized by Apple.'],
      ...THERE,
      [IconDeviceMobile, 'Put it on this phone', 'Open Lines here and add it to your Home Screen. That is how an iPhone lets it tell you when it needs you.'],
    ] as StartStep[],
  },
};

// --- the end ----------------------------------------------------------------------------------------

export const CLOSING = {
  turn: 'Your turn. Say hey.',
  /** Sent, for the moment it takes to open the app. */
  sent: ['On it.', 'Opening Lines.'],
  price: 'Costs nothing to try, with the Claude, ChatGPT or Antigravity plan you already have.',
};

export const FOOT = {
  marks: 'Agent names and marks belong to their makers. Lines is not affiliated with any of them.',
  links: [
    ['GitHub', REPO],
    ['Docs', README],
    ['Privacy', PRIVACY],
    ['Self-hosting', SELF_HOSTING],
  ],
};
