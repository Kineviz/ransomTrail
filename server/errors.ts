const SIGN_IN = 'Run "gcloud auth application-default login" in a terminal, then try again.';

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 10 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

/** Known error texts from BigQuery and Google sign-in, and what to tell people instead. */
const RULES: [RegExp, (m: RegExpMatchArray) => string][] = [
  [/Could not load the default credentials|invalid_grant|reauth/i, () => `Your Google sign-in has expired or is missing. ${SIGN_IN}`],
  [
    /Query exceeded limit for bytes billed: (\d+)\. (\d+) or higher required/i,
    (m) => `This chapter's query would scan ${formatBytes(Number(m[2]))}, over the ${formatBytes(Number(m[1]))} limit per query.`,
  ],
  [/Access Denied: Project ([\w.:-]+).*bigquery\.jobs\.create/i, (m) => `Your account can't run queries in ${m[1]}. Choose a project where you have the BigQuery Job User role.`],
  [/BigQuery API has not been used in project|SERVICE_DISABLED/i, () => 'The BigQuery API is turned off in this project. Turn it on in the Google Cloud console, or choose another project.'],
  [/billing (?:has not been enabled|is not enabled|account)/i, () => "This project has no billing account, so it can't run queries. Choose another project."],
  [/quotaExceeded|rateLimitExceeded/i, () => 'BigQuery turned the query away for now because of a quota in this project. Wait a minute and try again.'],
];

/** The message to show for an error: a plain explanation when the error is a known one, otherwise its own text. */
export function explainError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  for (const [pattern, explain] of RULES) {
    const match = message.match(pattern);
    if (match) return explain(match);
  }
  return message;
}
