import { plural } from "../plural";

/** Slovak texts of the prospecting run log and lead history, shared by the real run, the demo run and the seed. */
export const runLog = {
  researching: (campaign: string) => `Hľadám firmy pre kampaň ${campaign}`,
  researched: (searches: number) =>
    `Prieskum na webe hotový (${searches} ${plural(searches, "vyhľadávanie", "vyhľadávania", "vyhľadávaní")}). Hodnotím firmy…`,
  saved: (created: number, found: number) => `Nájdené firmy: ${found}, nové leady: ${created}.`,
  skipped: (company: string, reason: string) => `Neuložené: ${company} (${reason}).`,
  failed: (reason: string) => `Chyba: ${reason}`,
  foundEvent: (campaign: string | null, score: number, tier: string) =>
    `Nájdené AI vyhľadávaním${campaign ? ` (kampaň ${campaign})` : ""}. Skóre ${score}, tier ${tier}.`,
  /** Stored as the run error by closeStaleRuns. */
  interrupted: "Beh sa prerušil (napr. reštart servera). Spustite hľadanie znova.",
};

/** Start of a search line in the market analysis log. */
export const SEARCH_MARK = "Vyhľadávanie";

/** Slovak texts of the market analysis log, shared by the real analysis, the demo and the seed. */
export const marketLog = {
  researching: (title: string) => `Skúmam trh: ${title}`,
  /** One line per web search while the research runs; the page counts these lines for its progress bar. */
  searching: (n: number, query: string) => `${SEARCH_MARK} ${n}: ${query || "…"}`,
  researched: (searches: number) =>
    `Prieskum na webe hotový (${searches} ${plural(searches, "vyhľadávanie", "vyhľadávania", "vyhľadávaní")}). Píšem analýzu…`,
  saved: (companies: number, sources: number) =>
    `Analýza hotová: ${companies} ${plural(companies, "firma", "firmy", "firiem")}, ${sources} ${plural(sources, "zdroj", "zdroje", "zdrojov")}.`,
  /** Stored as the analysis error by closeStaleReports. */
  interrupted: "Analýza sa prerušila (napr. reštart servera). Spustite ju znova.",
  addedEvent: (title: string, day: string) => `Pridané z analýzy trhu ${title} (${day}).`,
};
