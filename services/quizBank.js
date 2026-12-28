import { Op } from "sequelize";
import Course from "../models/Course.js";
import Module from "../models/Module.js";
import Quiz from "../models/Quiz.js";

/**
 * End-of-module quizzes for the 11 programme modules, written from each module's
 * learning points (questions approved by Esther, 17 December 2026). Ten multiple-choice
 * questions each; learners need 80% to pass (PASS_PERCENTAGE in services/completion.js).
 *
 * `ensureModuleQuizzes()` adds each quiz to the last section of its course where the
 * course has no quiz yet. A quiz it added earlier (titled "Module N quiz: ...") is
 * brought up to date with the questions below. Any other quiz, written by the team in
 * the admin, is never touched.
 */

const q = (text, options, correctIndex, explanation) => ({ text, options, correctIndex, explanation, type: "mcq" });

export const QUIZ_BANK = [
  {
    module: 1,
    match: /foundations of the event industry/i,
    title: "Module 1 quiz: Foundations of the Event Industry",
    questions: [
      q("Which of these is the best way to classify an event?", ["By the number of vendors involved", "By its purpose, audience, format and scale", "By the colour of its decor", "By the day of the week it happens"], 1, "Purpose, audience, format and scale decide an event's budget, team, timeline and risk."),
      q("Why does the type of event matter to a planner?", ["It only changes the guest list", "It shapes the budget, team, timeline and risks", "It only affects the choice of venue", "It does not matter once the client has paid"], 1, "Each type of event places different demands on budget, staffing, time and risk."),
      q("A wedding, a birthday and an anniversary are all examples of which type of event?", ["Social events", "Corporate events", "Government events", "Trade shows"], 0, "Social events celebrate personal milestones and relationships."),
      q("What is the main measure of success for a corporate event?", ["How long the event lasts", "How expensive the decor looks", "How many guests post on social media", "Whether it meets a business goal, such as sales, learning or team engagement"], 3, "Corporate events are judged by the business result they deliver."),
      q("What is the main difference between an event coordinator and an event producer?", ["A producer only handles food", "There is no difference", "A coordinator manages logistics and details; a producer owns the creative and technical delivery of the whole show", "A coordinator only works on weekends"], 2, "The two roles work together but carry different responsibilities."),
      q("What separates a true event professional from someone who simply helps out?", ["Following professional standards and ethics", "Having a large social media following", "Owning expensive equipment", "Working only at large events"], 0, "Professional standards and ethics are what clients, vendors, staff and guests expect."),
      q("A vendor offers you a personal gift to recommend them to your client. What is the professional response?", ["Decline it, or declare it, and recommend the vendor who best fits the client", "Ask the vendor for a bigger gift", "Accept it without telling anyone", "Accept it and recommend them"], 0, "Your recommendation must serve the client, not your own benefit."),
      q("Which of these is an example of poor financial integrity?", ["Keeping business and personal money separate", "Sharing a clear quote before work starts", "Issuing receipts for every payment", "Adding hidden mark-ups the client never agreed to"], 3, "Hidden charges break the client's trust and damage your reputation."),
      q("Why do professional standards matter for a long-term events career?", ["They build trust, which brings repeat clients and referrals", "They are only needed for corporate clients", "They make events more expensive", "They replace the need for contracts"], 0, "Trust is what keeps clients coming back and recommending you."),
      q("Which statement about the African events industry is true?", ["It offers real opportunities alongside challenges, with clear career paths", "It is limited to weddings", "Only international companies can succeed in it", "It has no room for professional careers"], 0, "The module looks at both the opportunities and the challenges of the industry in Africa."),
    ],
  },
  {
    module: 2,
    match: /event planning and management/i,
    title: "Module 2 quiz: Event Planning and Management",
    questions: [
      q("What should you do first when a client contacts you about an event?", ["Design the invitations", "Book the venue", "Pay the vendors", "Hold a consultation to understand their needs"], 3, "Every good plan starts with understanding what the client really wants."),
      q("What is the main purpose of a client consultation?", ["To book the venue", "To uncover what the client really needs and turn it into a written brief", "To show the client your portfolio", "To agree the final price straight away"], 1, "A good consultation ends in a clear brief that everyone can work from."),
      q("What is an event brief?", ["The final invoice", "A list of vendors' phone numbers", "A short speech at the event", "A written summary of the client's goals, budget, guests, date and must-haves"], 3, "The brief is the reference point for every decision that follows."),
      q("Which of these is a fixed cost for an event?", ["Venue hire at a set price", "Printed menus charged per guest", "Catering charged per guest", "Drinks charged per bottle used"], 0, "A fixed cost stays the same whatever the number of guests."),
      q("Which of these is a variable cost for an event?", ["Catering charged per guest", "Stage hire at a set price", "The planner's flat fee", "Venue hire for the day"], 0, "A variable cost goes up or down with the number of guests or items."),
      q("Why should every event budget include a contingency line?", ["To pay the planner extra", "To cover unexpected costs without breaking the budget", "To impress the client", "It is not necessary"], 1, "Something unexpected always comes up; a contingency keeps the budget safe."),
      q("What must every vendor contract include?", ["Only the vendor's logo", "A promise of future work", "The scope of work, price, payment terms and cancellation terms", "The client's home address"], 2, "Clear scope, price, payment and cancellation terms protect both sides."),
      q("How should a master timeline be built?", ["By the vendors, without the planner", "Forwards from today, adding tasks as they come up", "Backwards from the event date", "Only in the final week"], 2, "Working back from the event date shows when every task must start."),
      q("Event risks are usually ranked by which two measures?", ["Guest count and menu", "Cost and colour", "Venue and date", "Likelihood and impact"], 3, "How likely a risk is and how much harm it would cause decide what to plan for first."),
      q("When should you make contingency plans for an event?", ["Never, because they cost too much", "Only for outdoor events", "Early in planning, once risks have been identified and ranked", "After something goes wrong"], 2, "Spotting and ranking risks early lets you plan for them before event day."),
    ],
  },
  {
    module: 3,
    match: /event design and guest experience/i,
    title: "Module 3 quiz: Event Design and Guest Experience",
    questions: [
      q("Which of these is one of the five design principles in this module?", ["Expense", "Speed", "Balance", "Volume"], 2, "The five principles are balance, proportion, emphasis, rhythm and unity."),
      q("In the 60-30-10 colour rule, what is the 10% for?", ["The supporting colour", "The main colour of the room", "The colour of the floor", "An accent colour"], 3, "60% is the dominant colour, 30% the supporting colour and 10% the accent."),
      q("Why should you think about cultural colour meanings when designing an event?", ["It changes the venue price", "The same colour can carry different meanings for different guests and occasions", "It only matters for weddings", "Colours mean the same thing everywhere"], 1, "The right colours respect the occasion and the guests' culture."),
      q("Why does guest flow matter when planning a floor layout?", ["It only matters for concerts", "It decides the price of the venue", "It reduces the number of guests", "It prevents bottlenecks and keeps sightlines clear"], 3, "Good flow moves guests easily and lets them see what matters."),
      q("What is a bottleneck in guest flow?", ["A drinks station", "A type of centrepiece", "A point where too many guests are pushed through too small a space", "The VIP section"], 2, "Bottlenecks cause queues, frustration and safety risks."),
      q("Why should sightlines be checked from seated eye level?", ["It is only needed for weddings", "Cameras are placed on the floor", "It saves money on decor", "Most guests will watch the key moments while seated"], 3, "What looks clear standing up can be blocked for a seated guest."),
      q("Why should accessibility be built into an event layout?", ["It is only needed if a guest complains", "So every guest, including those with limited mobility, can move around and take part", "It only matters for outdoor events", "It makes the event more expensive"], 1, "A good layout works for every guest, not just most of them."),
      q("What is guest journey mapping?", ["Giving guests directions to the venue", "Mapping every step a guest takes, to design memorable moments and remove friction", "Drawing the venue's fire exits", "Planning the seating chart only"], 1, "Mapping the whole journey shows where to delight guests and where things go wrong."),
      q("What is a mood board for?", ["Listing the guests' moods", "Showing the design idea so the client can approve it and vendors can follow it", "Tracking the budget", "Recording the client's complaints"], 1, "A clear mood board turns vague ideas into a brief every vendor can follow."),
      q("When should the client approve the mood board?", ["Before vendor deposits are paid", "After the event", "On the event day", "It never needs approval"], 0, "Approval before deposits avoids paying for a design the client does not want."),
    ],
  },
  {
    module: 4,
    match: /event operations and production/i,
    title: "Module 4 quiz: Event Operations and Production",
    questions: [
      q("What is the first step in production planning?", ["Sending invitations", "Turning the event design into a list of technical requirements", "Printing the programme", "Booking the band"], 1, "Your design decides what power, rigging, sound and lighting you need."),
      q("Why should you check what a venue can support before you commit to a design?", ["Venues charge more for questions", "It is a legal requirement in every country", "The venue may not have the power, access or rigging the design needs", "It is not necessary"], 2, "A design is only as good as what the venue can actually support."),
      q("Why must you check the venue's power supply early?", ["It only matters at night", "Sound, lighting and AV may need more power than the venue can provide", "Venues always have unlimited power", "It affects the menu"], 1, "Running out of power on the day can stop the whole event."),
      q("On setup day, what usually goes in first?", ["Structures, staging and rigging", "Table name cards", "Floral centrepieces", "Guest favours"], 0, "Heavy, structural work goes first so finishing touches are not damaged."),
      q("Why should each vendor get a set arrival time on setup day?", ["To avoid clashes at the loading area and keep setup in the right order", "Vendors prefer to arrive at the same time", "To charge them for lateness", "It is not necessary"], 0, "Staggered arrivals keep access clear and setup on schedule."),
      q("What is a run of show?", ["A minute-by-minute plan of the event, with every cue", "The final budget report", "A list of the guests' names", "The vendors' invoices"], 0, "The run of show keeps everyone on the same timing and cues."),
      q("Where should buffer time go in a run of show?", ["Nowhere; it wastes time", "Only at the very end", "Between key segments, so delays can be absorbed", "Only before the event starts"], 2, "Buffers stop one delay from pushing back the whole programme."),
      q("When should the final walkthrough happen?", ["Before the doors open on event day", "After the guests have left", "It is optional", "The week before the event"], 0, "A final walkthrough catches problems while there is still time to fix them."),
      q("When should you confirm a vendor delivered everything agreed?", ["Before you make the final payment", "A month after the event", "Only if the client complains", "Never"], 0, "Once the final payment is made, you lose your leverage to fix problems."),
      q("What should happen at breakdown, after the event?", ["Everyone leaves at once", "The planner sends the final invoice only", "Nothing; the event is over", "Vendors are signed off, the budget is reconciled and lessons are captured"], 3, "A good wrap-up protects your money, your vendor relationships and your next event."),
    ],
  },
  {
    module: 5,
    match: /eventpreneur/i,
    title: "Module 5 quiz: The Eventpreneur: Building Your Business",
    questions: [
      q("Why should you choose the right business structure early?", ["It has no effect on your business", "It is only for large companies", "It affects your legal protection, how you are taxed and how clients see you", "It decides your event prices"], 2, "The right structure protects you and makes you look credible to clients."),
      q("What is a niche?", ["A type of business registration", "A discount for new clients", "Any event a client will pay for", "A focused area where your strengths meet real demand"], 3, "A clear niche helps the right clients find and choose you."),
      q("What does a positioning statement tell clients?", ["Where your office is", "Your full price list", "Your opening hours", "Who you serve and why you are different"], 3, "Positioning makes it easy for clients to understand why they should choose you."),
      q("How can you build a portfolio that wins trust with only a few events behind you?", ["Wait until you have done 50 events", "Leave the portfolio empty", "Use other planners' photos", "Show your few events well, with clear photos, results and client feedback"], 3, "Honest, well-presented work builds trust, however few events you have done."),
      q("What is a styled shoot?", ["A paid client event", "A camera brand", "A fashion show", "A planned photo shoot you create to show your style and build your portfolio"], 3, "A styled shoot lets you show your work before clients hire you for it."),
      q("What does full-cost pricing include?", ["Whatever competitors charge", "Direct costs, overheads, your time and your profit", "Only the vendor fees", "Only the cost of materials"], 1, "Pricing that leaves out overheads or your time loses you money."),
      q("What is the best way to respond when a client says your price is too high?", ["Cut your price straight away", "Explain the value of what is included, or offer a smaller package", "Copy a competitor's price", "Refuse to speak to them again"], 1, "Defend your price with value and packages instead of discounting."),
      q("Where do many event businesses get their best clients?", ["Only from paid adverts", "Cold calls to strangers", "Random social media comments", "Referrals from happy clients and vendors"], 3, "Referred clients already trust you, so they book faster."),
      q("Why should every client sign a contract?", ["It is only a formality", "It protects both sides and sets out the scope, payments and cancellation terms", "It is only for big events", "It replaces the need for invoices"], 1, "A written agreement prevents disputes and protects your income."),
      q("Why does an event business need contracts, tools and simple systems?", ["To impress competitors", "Because clients will not pay without software", "So the business does not run on memory, and you are protected", "They are only for large companies"], 2, "Systems make your business reliable and let it grow beyond you."),
    ],
  },
  {
    module: 6,
    match: /business strategy and operations/i,
    title: "Module 6 quiz: Business Strategy and Operations",
    questions: [
      q("What is the difference between strategy and operations?", ["Operations is only about money", "Strategy is only for large companies", "Strategy sets where the business is going; operations is the day-to-day work of getting there", "There is no difference"], 2, "You need both: a direction, and the daily work that moves you towards it."),
      q("What does SWOT stand for?", ["Strengths, Weaknesses, Opportunities, Threats", "Staff, Wages, Overheads, Tax", "Strategy, Workflow, Operations, Teams", "Sales, Work, Orders, Targets"], 0, "A SWOT analysis looks at what is inside and outside your business."),
      q("Which of these is the strongest business goal?", ["Book 20 paid corporate events by December 2027", "Grow the business", "Be the best", "Get more clients"], 0, "A strong goal is specific, measurable and has a deadline."),
      q("What is an operational bottleneck?", ["A difficult client", "A type of event decoration", "The point in your process that limits how much work you can take on", "A busy season"], 2, "Finding the bottleneck shows where to invest so you do not overcommit."),
      q("As the business grows, what should the founder keep doing?", ["Setting direction, protecting key relationships and making the big decisions", "Only social media", "Nothing; hand everything over", "Every task, personally"], 0, "The founder's time is best spent where no one else can step in."),
      q("When is it time to make your first hire?", ["Only when a friend needs a job", "Never; do everything yourself", "When there is regular work you cannot do well yourself and can afford to pay for", "As soon as you register the business"], 2, "Hire for a clear, regular need that the business can pay for."),
      q("How should you delegate a task without losing quality?", ["Only delegate tasks you dislike", "Explain the standard, show how it is done, check the result, then give more responsibility", "Do it yourself instead", "Hand it over and never check"], 1, "Clear standards and early checks build a team you can trust."),
      q("What is a KPI?", ["A type of business registration", "A marketing campaign", "A client's payment plan", "A number you track to see whether you are reaching a goal"], 3, "KPIs show what is working so you can decide what to change."),
      q("Which of these is a vanity metric?", ["Profit per event", "Number of Instagram likes", "Enquiry-to-booking rate", "Repeat client rate"], 1, "Vanity metrics look good but do not tell you how the business is doing."),
      q("Why should an event business compete on value, not just price?", ["Competing only on price shrinks your profit and attracts the wrong clients", "Clients never compare prices", "Because low prices are illegal", "Value does not matter to clients"], 0, "Value lets you charge fairly and keep the clients who appreciate your work."),
    ],
  },
  {
    module: 7,
    match: /finance,? pricing and legal/i,
    title: "Module 7 quiz: Finance, Pricing and Legal Compliance",
    questions: [
      q("Which financial statement shows whether the business made a profit over a period?", ["Balance sheet", "Cash flow statement", "Profit and loss statement", "Bank statement"], 2, "The profit and loss statement compares income with costs for a period."),
      q("Why should business money and personal money be kept separate?", ["It earns more interest", "The bank requires two accounts", "So you can see how the business is really doing, and keep clean records for tax", "It does not matter"], 2, "Mixing the two hides whether the business is making money."),
      q("What is the difference between profit and cash in hand?", ["Cash is always higher than profit", "Profit only counts after tax", "They are the same thing", "Profit is what you earned on paper; cash is the money you actually have available now"], 3, "A profitable business can still run out of cash if clients pay late."),
      q("What is the best way to protect your cash flow on a big event?", ["Avoid written invoices", "Pay all vendors upfront from your own money", "Agree a payment schedule with a deposit before work begins", "Ask for payment only after the event"], 2, "Deposits and staged payments keep money coming in as costs go out."),
      q("When should the final balance for an event be collected?", ["Only if the client is happy", "Three months after the event", "On the morning of the event, in cash", "Before the event"], 3, "Collecting the balance before the event means you are never chasing money afterwards."),
      q("What should a professional invoice include?", ["A photo of the event", "Only the total amount", "Your personal phone number only", "Your business and client details, the services, the amounts, the due date and how to pay"], 3, "A complete invoice gets paid faster and keeps your records clean."),
      q("A client is late paying. What should you do first?", ["Follow up politely but firmly in writing, pointing to the agreed payment terms", "Cancel the event at once", "Post about it on social media", "Say nothing and hope they pay"], 0, "A calm written reminder keeps the relationship and protects your position."),
      q("What should you do when you are unsure about your tax obligations?", ["Ignore them until someone asks", "Get professional advice", "Stop issuing invoices", "Copy what a friend does"], 1, "Rules vary, so get advice from a qualified professional."),
      q("What does a limitation of liability clause do?", ["Sets the event date", "Removes all responsibility from the business", "Lists the vendors", "Caps how much the business can be held responsible for if something goes wrong"], 3, "It stops one problem from costing more than the business can bear."),
      q("How do insurance and well-written contracts help an event business?", ["They limit your liability and protect the business when something goes wrong", "They guarantee more clients", "They are only for venues", "They replace the need for planning"], 0, "Contracts and insurance protect you from costs you cannot control."),
    ],
  },
  {
    module: 8,
    match: /marketing,? sales and client acquisition/i,
    title: "Module 8 quiz: Marketing, Sales and Client Acquisition",
    questions: [
      q("Why should you build an annual marketing calendar?", ["Because social media requires it", "To replace sales conversations", "To post every hour", "To get ahead of your busy seasons instead of posting when you remember"], 3, "Planning ahead means your marketing is working before the busy season arrives."),
      q("When should you start marketing for a busy season?", ["After it ends", "Only when work is slow", "During the busy season", "Well before it, so clients book early"], 3, "Clients book ahead, so your marketing must reach them first."),
      q("How should you choose which social media platforms to use?", ["Choose the ones where your ideal clients spend their time", "Use every platform at once", "Choose the one your friends use", "Use whichever is newest"], 0, "Focus on the platforms that reach the clients you want."),
      q("Why can doing one platform well beat a thin presence on many?", ["It does not matter", "Clients only use one app", "Consistent, quality content on one platform builds a real audience", "Platforms charge for extra accounts"], 2, "Depth builds trust; being everywhere half-heartedly does not."),
      q("What helps most to build credibility and get featured in the media?", ["Avoiding the press", "Content, case studies and PR that show real results", "Paying for followers", "Posting the same photo every day"], 1, "Real stories and results earn trust and attention."),
      q("What makes a story newsworthy to the media?", ["It is new, relevant and interesting to their audience", "It is an advert", "It lists your prices", "It is long"], 0, "Journalists cover stories their audience cares about, not adverts."),
      q("What is a sales pipeline?", ["A way of tracking every enquiry until it becomes a booking", "Your bank statement", "A list of vendors", "A type of event decor"], 0, "Tracking each lead makes sure no enquiry is forgotten."),
      q("What should a proposal include to win the booking?", ["Your full company history", "The client's goals, what you will deliver, the price and a clear next step", "Photos of other planners' events", "Only your price"], 1, "A proposal that reflects the client's goals and asks for a decision converts better."),
      q("Why should you market to past clients?", ["They will not reply", "It costs more than finding new clients", "It is not allowed", "They already trust you and can book again or refer others"], 3, "Past clients are often your easiest source of new bookings and referrals."),
      q("How do you know whether a campaign worked?", ["By comparing results such as enquiries and bookings against the goal you set", "By how much you enjoyed it", "By the number of posts made", "You cannot know"], 0, "Measuring against a goal shows what to repeat and what to drop."),
    ],
  },
  {
    module: 9,
    match: /leadership/i,
    title: "Module 9 quiz: Leadership, Emotional Intelligence and Teams",
    questions: [
      q("Which of these is one of the four parts of emotional intelligence?", ["Self-awareness", "Speed", "Budgeting", "Public speaking"], 0, "Emotional intelligence starts with understanding your own emotions."),
      q("What does emotional intelligence help you do under pressure?", ["Choose your response instead of reacting", "Make decisions faster without thinking", "Hide your emotions completely", "Avoid all difficult conversations"], 0, "Emotional intelligence gives you the space to respond calmly."),
      q("Which approach to leadership works best on event teams?", ["Adapting your style to each team member and each moment", "Using one fixed style with everyone", "Leaving the team to manage itself", "Leading only by giving orders"], 0, "Different people and moments need different kinds of leadership."),
      q("In a conflict, what is an underlying interest?", ["The cost of the event", "The real need or concern behind what they say", "What the person says they want", "The other person's job title"], 1, "Solving the real need ends the conflict; arguing over positions does not."),
      q("What is the best way to resolve a conflict between two team members?", ["Send both of them home", "Find out what each person really needs and work towards a solution", "Ignore it until the event is over", "Take the side of the more senior person"], 1, "Understanding the real need behind each position leads to lasting solutions."),
      q("How can you motivate an event team day to day?", ["Shout when things go wrong", "Only with money", "Recognise good work, explain why tasks matter and set clear expectations", "Leave them alone"], 2, "People give their best when they feel valued and know what good looks like."),
      q("When is the best time for detailed feedback to a team member?", ["By email to the whole team", "Never", "In front of guests during the event", "After the event, in private"], 3, "Private feedback after the event is heard better and keeps the event running."),
      q("Which of these is an early sign of fatigue in your team?", ["Asking questions", "More mistakes and shorter tempers than usual", "Arriving early", "Laughing during breaks"], 1, "Spotting fatigue early lets you step in before it causes problems."),
      q("How is burnout different from ordinary event-day stress?", ["It is the same thing", "Burnout only affects new planners", "Burnout only lasts an hour", "Burnout is long-term exhaustion that does not go away after rest"], 3, "Stress passes after the event; burnout stays and needs real change."),
      q("Which of these helps prevent burnout in an events career?", ["Building rest, boundaries and support into your routine", "Ignoring stress until the season ends", "Working through every weekend", "Taking on every job offered"], 0, "Resilience comes from habits that protect your energy over time."),
    ],
  },
  {
    module: 10,
    match: /technology,? ai and productivity/i,
    title: "Module 10 quiz: Technology, AI and Productivity Tools",
    questions: [
      q("Which of these is a core category of event software?", ["Photo filters", "Video games", "Music streaming", "Registration and ticketing"], 3, "Registration and ticketing tools manage guests and payments."),
      q("What should guide your choice of event software?", ["Whatever your competitor uses", "The most expensive option", "The tool with the most features", "Tools that fit the size of your business and work well together"], 3, "The right tool fits your business and connects to your other tools."),
      q("Which statement about AI tools in event planning is true?", ["They are always accurate", "They cannot be used for events", "They can replace the planner completely", "They can speed up planning and design, but their work still needs your checking"], 3, "AI saves time, but you remain responsible for the quality of the work."),
      q("Before putting client information into an AI tool, what should you think about?", ["Whether the tool has a nice logo", "Nothing; AI tools are always private", "How long the answer will be", "Client privacy: leave out personal or sensitive details"], 3, "Protecting client information is part of being a professional."),
      q("How do shared documents and team communication tools help on event day?", ["They make the event more expensive", "They are only for large teams", "They cut confusion because everyone works from the same information", "They replace the run of show"], 2, "One shared source of truth keeps the whole team aligned."),
      q("Why is it a problem to mix urgent and non-urgent messages in one channel?", ["Clients prefer email", "It is not a problem", "Urgent messages get buried and missed", "It uses too much data"], 2, "Separate channels make sure urgent messages are seen at once."),
      q("Which task is a good candidate for automation?", ["A personal thank-you call to a key client", "Sending the same payment reminder to every client", "Designing a new concept", "Resolving a complaint"], 1, "Automate repetitive admin, and keep the personal touch where clients value it."),
      q("What should you keep when you automate client communication?", ["Only social media posts", "Nothing; let the tools do it all", "Only the invoices", "The personal touch clients expect"], 3, "Clients book people, not robots."),
      q("Why should an event business collect simple data?", ["Because clients ask for spreadsheets", "It is not useful", "To make better business decisions", "To fill up storage"], 2, "Even simple numbers show what is working and what is not."),
      q("Why is it risky to make decisions based on one standout event?", ["Data is always wrong", "Clients do not like data", "It takes too long", "One event may not show the normal pattern"], 3, "Look for patterns across several events before changing course."),
    ],
  },
  {
    module: 11,
    match: /photography|videography|content creation/i,
    title: "Module 11 quiz: Photography, Videography and Content Creation",
    questions: [
      q("What is the difference between documenting and storytelling?", ["Storytelling uses only video", "There is no difference", "Documenting is only for weddings", "Documenting records what happened; storytelling shapes it to make people feel something"], 3, "Stories, not just records, are what move people to book."),
      q("What should you prepare before photographing or filming an event?", ["A list of filters", "A new camera", "A clear goal, content pillars, a shot list and the right permissions", "Nothing; just start shooting"], 2, "Planning makes sure you capture the moments that tell your story."),
      q("Why should you plan a shot list before the event?", ["To make the photographer's job longer", "So guests can pose", "It is not needed", "So key moments are not missed"], 3, "Many key moments happen once and cannot be repeated."),
      q("What should you get before posting guests' photos for marketing?", ["A bigger camera budget", "A new phone", "Nothing", "Their permission"], 3, "Consent protects your guests and your reputation."),
      q("Which of these improves event photography the most?", ["Taking photos only from far away", "Working with the available light and good composition", "Zooming in as much as possible", "Always using the camera flash"], 1, "Light and composition matter more than expensive equipment."),
      q("What matters most when filming a short testimonial?", ["Using every camera angle", "Clean audio and a steady shot", "Recording for a long time", "Background music"], 1, "People will forgive simple visuals, but not poor sound."),
      q("Why should you organise and back up your files after every event?", ["So you never lose work and can deliver to clients on time", "To use more storage", "It is not necessary", "Because clients ask to see your hard drive"], 0, "Good file habits protect your work and your reputation."),
      q("What is the three-copy backup rule?", ["Keep three copies of your files, in more than one place", "Use three cameras", "Edit each photo three times", "Post three times a day"], 0, "If one copy is lost or damaged, the others are safe."),
      q("How can one event become a month of marketing?", ["Post every photo on the same day", "Only post the best photo", "Wait for the client to post first", "Plan a four-week content calendar with hooks and captions that bring enquiries"], 3, "Spreading your content over weeks keeps you visible and brings in enquiries."),
      q("Why are saves and shares better signals than likes?", ["Likes do not count", "They show people found the content valuable enough to keep or pass on", "They cost money", "They are easier to get"], 1, "Saves and shares spread your work to new potential clients."),
    ],
  },
];

/**
 * Adds each module's quiz to the last section of its course, where that section has
 * no quiz yet. Courses are found by their programme module number, or by title.
 * Returns the titles of the quizzes added or updated.
 */
// Postgres stores JSON keys in its own order, so compare field by field.
const questionKey = (list) =>
  JSON.stringify((list || []).map((x) => [x._id, x.text, x.options, x.correctIndex, x.explanation]));
const sameQuestions = (a, b) => questionKey(a) === questionKey(b);

const QUIZ_DESCRIPTION =
  "Answer ten questions to check what you have learned. You need 80% (8 out of 10) to pass, and you can try again.";

export async function ensureModuleQuizzes() {
  const added = [];
  for (const entry of QUIZ_BANK) {
    const course =
      (await Course.findOne({ where: { programmeModule: entry.module, pricingType: { [Op.ne]: "free" } }, order: [["createdAt", "ASC"]] })) ||
      (await Course.findOne({
        where: { title: { [Op.iRegexp]: entry.match.source } },
        order: [["createdAt", "ASC"]],
      }));
    if (!course) continue;
    const sections = await Module.findAll({
      where: { courseId: course.id },
      order: [["order", "DESC"], ["createdAt", "DESC"]],
    });
    if (!sections.length) continue;
    const quizzes = await Quiz.findAll({ where: { moduleId: sections.map((s) => s.id) } });
    const questions = entry.questions.map((question, i) => ({ ...question, _id: `m${entry.module}-q${i + 1}` }));
    const ours = quizzes.find((quiz) => /^Module \d+ quiz:/.test(quiz.title || ""));
    if (ours) {
      if (sameQuestions(ours.questions, questions) === false || ours.title !== entry.title) {
        await ours.update({ title: entry.title, description: QUIZ_DESCRIPTION, questions });
        added.push(entry.title);
      }
      continue;
    }
    if (quizzes.length) continue;
    await Quiz.create({
      moduleId: sections[0].id,
      title: entry.title,
      description: QUIZ_DESCRIPTION,
      questions,
    });
    added.push(entry.title);
  }
  return added;
}
