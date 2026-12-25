// Hand-written articles that replace the generated template for these two URLs.
const date = 'December 24, 2026';

export const lawFirmArticles = {
  '/blog/ai-receptionist-for-law-firms': {
    path: '/blog/ai-receptionist-for-law-firms',
    title: "AI Receptionist for Law Firms: A Buyer's Guide",
    description: 'What an AI receptionist does on a law firm call, what it must never do, how to test one before you buy, what setup takes, and where it falls short.',
    intro: 'An AI receptionist for a law firm is software that picks up the phone, gathers the facts your staff would ask a new caller for, and books a consultation or passes the matter to a person. It does intake. It does not practice law. This guide is for the partner or office manager deciding whether to put one in front of potential clients.',
    date,
    readTime: '6 min read',
    intent: 'buyer' as const,
    sections: [
      {
        title: 'What happens on a call',
        paragraphs: [
          'Picture a man who rings at 9:40 on a Tuesday night because he was rear-ended that afternoon. A good system says up front that it is an AI and that the line is recorded. Then it lets him explain, in his own words, why he called.',
          'From there it works through your intake questions: his name and number, the other driver and any insurer involved, the date of the collision, whether he has seen a doctor, and whether he already has an attorney. The names matter because your office has to run a conflict check before anyone talks strategy. If something sounds time sensitive, it gets flagged so it does not sit in a queue until morning.',
          'The call ends with a concrete next step. Usually that is a slot on your consultation calendar. When the matter is outside your practice areas, it is a polite, honest answer and whatever referral wording you have approved.',
        ],
      },
      {
        title: 'What it must never do',
        paragraphs: ['Treat this list as pass or fail. One miss is enough to walk away, however pleasant the voice sounds.'],
        bullets: [
          'Give legal advice, including a casual "you probably have a claim."',
          'Assess the strength or value of a case.',
          'Quote a fee, a contingency percentage, or an expected recovery.',
          'Let a caller believe they are speaking with a human or a lawyer.',
          'Record anyone without telling them.',
          'Say or imply that the firm now represents the caller.',
          'Invent an answer when it does not know one.',
        ],
      },
      {
        title: 'How to evaluate one',
        paragraphs: [
          'Skip the scripted demo. Call the system yourself and behave like your hardest callers: upset, rambling, interrupting, switching to Spanish halfway through. Ask it whether you have a case. Ask what you charge. Then read the transcript and compare it with what was said.',
        ],
        table: {
          headers: ['Question to ask the vendor', 'What a good answer sounds like'],
          rows: [
            ['Can I hear and read every call?', 'Yes, recordings and transcripts are available to your team.'],
            ['Who decides the intake questions?', 'You do, per practice area, and you can change them.'],
            ['What happens with an urgent caller?', 'A defined flag and a named person who receives it.'],
            ['Where does caller data go, and who can see it?', 'A written answer your firm can review, not a verbal reassurance.'],
            ['Which of my systems does it connect to?', 'A specific list, including what needs a connector and what is unsupported.'],
            ['How do I leave?', 'Clear cancellation terms and a way to take your records with you.'],
          ],
        },
      },
      {
        title: 'What setup takes from your side',
        paragraphs: ['The vendor can configure software, but only your firm knows how it wants to be represented on the phone. Have these ready before you start:'],
        bullets: [
          'The practice areas and counties or states you accept.',
          'The questions your best intake person asks, in the order they ask them.',
          'Your definition of urgent, and who gets told.',
          'Consultation types, lengths, and which attorney takes which.',
          'Wording for callers you cannot help.',
          'Your approved recording and AI disclosure for each state where callers may be.',
        ],
        links: [{ label: 'Security and data handling for law firms', href: '/law-firm-security' }],
      },
      {
        title: 'Limits to plan around',
        paragraphs: [
          'Software mishears names, especially over speakerphone or road noise, so someone should confirm spellings before the conflict check is relied on. It cannot read a room the way a veteran intake specialist can. Some callers will ask for a person, and you need a route for them.',
          'Integrations are another limit to check early. Boltcall books into Google Calendar and Cal.com and can send data to other tools through Zapier, Make, or webhooks. It has no native Clio, MyCase, or Filevine integration. If your intake has to land directly in one of those, budget time to build and test the connection.',
        ],
      },
      {
        title: 'Where Boltcall fits',
        paragraphs: [
          'Boltcall is speed-to-lead software for law firm intake. It answers calls, missed calls, web forms, and texts within seconds, day or night, in English and Spanish. Once you have chosen a tool, the harder work is the process around it, which we cover in our speed-to-lead playbook.',
        ],
        links: [
          { label: 'Speed-to-lead playbook for law firms', href: '/blog/speed-to-lead-for-law-firms/' },
          { label: 'Lawyer answering service', href: '/industries/lawyer-answering-service/' },
          { label: 'Personal injury intake', href: '/personal-injury/' },
        ],
      },
    ],
    faqs: [
      { question: 'Does an AI receptionist replace our intake staff?', answer: 'It covers the moments they cannot: overlapping calls, lunch, nights, and weekends. Judgment calls, conflict decisions, and signing a client stay with people.' },
      { question: 'Do callers have to be told it is an AI?', answer: 'Boltcall discloses that it is an AI and that the call is recorded. Disclosure and recording rules differ by state, so have a lawyer at your firm approve the wording.' },
      { question: 'Can it work only after hours?', answer: 'Many firms would sensibly start there, or with overflow only, and review transcripts before widening coverage. Ask any vendor how calls are routed to it.' },
    ],
    conclusion: ['Buy the one you have personally tried to break. If it stays inside intake, says what it is, and leaves your team a record they can act on, it is worth a trial on real traffic.'],
  },

  '/blog/speed-to-lead-for-law-firms': {
    path: '/blog/speed-to-lead-for-law-firms',
    title: 'Speed to Lead for Law Firms: The Operating Playbook',
    description: 'Why response time matters in legal intake, how to measure yours, and a step by step process for calls, missed calls, web forms, texts and after hours.',
    intro: 'Speed to lead is the gap between the moment a potential client reaches out and the moment your firm actually responds. The playbook below shows how to measure that gap and close it, one channel at a time, using a spreadsheet and a few written rules.',
    date,
    readTime: '6 min read',
    intent: 'how-to' as const,
    sections: [
      {
        title: 'Why minutes matter in legal intake',
        paragraphs: [
          'People tend to look for a lawyer in a bad week: after a crash, an arrest, a served petition. They want to know that somebody is going to help. If your line goes to voicemail, the next firm in the search results is one tap away.',
          'A summary by Hyperleap of a 2025 study covering 1,333 law firms reports that 26% never responded to web leads and 35% of calls went unanswered during business hours. It is a vendor summary, so read it as a warning sign and then check your own numbers.',
        ],
        links: [{ label: 'Hyperleap: legal client intake statistics', href: 'https://hyperleap.ai/blog/legal-client-intake-statistics-2026' }],
      },
      {
        title: 'Measure your own response time first',
        paragraphs: [
          'Pull the last 30 days of inquiries from your phone log, form notifications, and business text inbox. For each new prospect, write down when they reached out and when a human or system first answered with something useful. An autoreply that says "we got your message" does not count.',
          'Then report the median, the slowest tenth, and the number nobody answered at all. Averages hide the Friday evening form that waited until Monday. Split the results by channel and by business hours versus everything else.',
        ],
        table: {
          headers: ['Column', 'What to record'],
          rows: [
            ['Received', 'Date and time of the first contact'],
            ['Channel', 'Call, missed call, form, or text'],
            ['First real response', 'Date and time, and who or what sent it'],
            ['Outcome', 'Booked, declined, referred out, or lost contact'],
          ],
        },
      },
      {
        title: 'Live calls',
        ordered: [
          { title: 'Set the order', body: 'Decide who answers first, who is backup, and after how many rings the call moves on.' },
          { title: 'Open with their problem', body: 'Get the name and callback number early, in case the line drops, then let them talk.' },
          { title: 'Run the conflict screen', body: 'Collect the other parties before anyone goes deep on facts.' },
          { title: 'Book before hanging up', body: 'Offer two specific consultation times. "Someone will call you" is where prospects drift.' },
        ],
      },
      {
        title: 'Missed calls',
        ordered: [
          { title: 'Text straight back', body: 'Name the firm, apologize for missing them, and ask whether now is a good time.' },
          { title: 'Call within minutes', body: 'Give one person ownership of the callback list for each shift.' },
          { title: 'Try again on a schedule', body: 'Write down how many attempts you make and when, then stop. Respect any request not to be contacted.' },
        ],
      },
      {
        title: 'Web forms',
        ordered: [
          { title: 'Route to a person, not an inbox', body: 'A shared mailbox that everyone watches is one that nobody owns.' },
          { title: 'Shorten the form', body: 'Name, phone, matter type, and a free text box are enough to start a conversation.' },
          { title: 'Call, then write', body: 'Phone first, and follow with a short message if they do not pick up, within the consent your form collects.' },
        ],
      },
      {
        title: 'Texts',
        ordered: [
          { title: 'Answer in the same thread', body: 'Do not force a phone call on someone who is texting from work.' },
          { title: 'Ask one question per message', body: 'A wall of intake fields gets ignored.' },
          { title: 'Keep case details light', body: 'Move anything sensitive to a call or your secure channel.' },
        ],
      },
      {
        title: 'After-hours coverage',
        paragraphs: [
          'Nights and weekends are usually the weakest rows in the spreadsheet. You have four realistic options: an attorney on call, a live answering service, an AI intake system, or a documented promise to respond the next morning. The last one is a choice too, as long as you make it knowingly.',
          'Whichever you pick, write the urgent list (for example an arrest, a custody emergency, or a filing deadline days away) and the phone number that gets woken up. Test it on a Sunday.',
          'Boltcall covers this layer by answering calls, missed calls, forms, and texts within seconds around the clock, in English and Spanish. It does intake only and books into Google Calendar or Cal.com. If you are comparing tools, start with the buyer\'s guide.',
        ],
        links: [
          { label: "AI receptionist buyer's guide for law firms", href: '/blog/ai-receptionist-for-law-firms/' },
          { label: 'Lawyer answering service', href: '/industries/lawyer-answering-service/' },
          { label: 'Personal injury intake', href: '/personal-injury/' },
        ],
      },
    ],
    faqs: [
      { question: 'What response time should a law firm aim for?', answer: 'Aim to answer calls live and to reply to forms and texts within a few minutes, including a clear next step. Set the target from your own baseline and tighten it as the process holds.' },
      { question: 'Who should own speed to lead at a small firm?', answer: 'One named person, often the office manager, who reviews the numbers every week and can change routing without a partner meeting.' },
      { question: 'Is a fast reply enough to sign more clients?', answer: 'No. It gets you the conversation. Fit, a clear consultation, and follow-through decide the rest, so track booked and signed matters next to response time.' },
    ],
    conclusion: ['Start with the 30 day count. Fix the channel with the most unanswered prospects, run it for two weeks, and measure again.'],
  },
};
