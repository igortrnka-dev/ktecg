/**
 * The owner's sales focus (2026-12-01): small and mid-sized companies. Large corporations are hard for KTechnology to
 * get into (central procurement, framework agreements with big agencies), so every Claude step prefers SMEs. This
 * rule wins over anything older in the company profile (it used to say "mid-size and larger").
 */
export const SME_FOCUS = `Target company size (this overrides any other size statement above): KTechnology sells to
small and mid-sized companies, about 10-250 employees (up to about 500 for a family-owned or independent mid-sized
manufacturer, the German "Mittelstand"). There the owner, managing director, plant or production manager decides
quickly and directly. Avoid large corporations and groups (over about 1000 employees, listed companies, global groups,
their subsidiaries and plants): they buy through central procurement and framework agreements and are very hard for
KTechnology to win. When size is unknown, judge from the company's description, revenue, sites and ownership.`;

/** For scoring and tiers. */
export const SME_SCORING = `Score company size as part of fit: a small or mid-sized company (about 10-250 employees,
independent or family-owned) scores high; a company of about 250-1000 employees scores lower; a large corporation,
group or its subsidiary (over about 1000 employees) is tier C with a score of at most 40, however strong its signals.`;
