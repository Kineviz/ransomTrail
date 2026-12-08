# Ransom Trail

**Follow the WannaCry ransom through the public Bitcoin ledger, step by step, on a live GPU graph canvas.**

Ransom Trail is a local web app that investigates a real case on real data. In May 2017 the WannaCry ransomware asked its victims to pay in bitcoin to three addresses. Every one of those payments, and everything that happened to the money afterwards, is still on the public ledger. The app reads that ledger from Google BigQuery with your own Google account and walks you through the case in eight steps, the way an anti-money-laundering investigator would: who paid, when the wallets were emptied, where the money went, and which services it reached.

Every graph is drawn with [kineviz.gl](https://gl.kineviz.com), a GPU graph engine, driven through [gl-mcp](https://www.npmjs.com/package/@kineviz/gl-mcp), the MCP server that gives code and AI agents typed verbs for a live kineviz.gl canvas.

![Step 7: the routes that carried the ransom to the service picked light up, and the rest of the graph fades back](docs/media/hero.webp)

## Contents

- [What you will see](#what-you-will-see)
- [Quick start](#quick-start)
- [Using your own Google account](#using-your-own-google-account)
- [What it costs](#what-it-costs)
- [How it is built: kineviz.gl and gl-mcp](#how-it-is-built-kinevizgl-and-gl-mcp)
- [Use gl-mcp with your own AI agent](#use-gl-mcp-with-your-own-ai-agent)
- [How the analysis works](#how-the-analysis-works)
- [Configuration](#configuration)
- [Development](#development)
- [License](#license)

## What you will see

The case is told in eight steps. Each one asks a question, draws the answer, and writes what it found into a case log.

| # | Step | The question | kineviz.gl features on show |
|---|------|--------------|-----------------------------|
| 1 | The alert | Who paid the three addresses on the ransom note? | Timeline playback, fold leaves into their hub, edge width by amount |
| 2 | Who paid | Which payments came through exchanges, and which addresses belong to one payer? | Color by property, merge nodes by key, node halo |
| 3 | The cash-out | How were the wallets emptied? | Timeline by the minute, layered layout, particles along edges |
| 4 | Following the money | Where did the money go, hop by hop? | Force layout, color by property, trace reach, edge flow |
| 5 | Mixed with other money | How much of each transfer is still ransom? | Sequential color, size by property, select nodes |
| 6 | One owner, many addresses | Which addresses does one owner control? | Merge nodes by key, halo and pulse |
| 7 | Where it landed | Which services took the ransom, and by which routes? | Betweenness, route highlight with focus and context, fly to nodes |
| 8 | The case file | What evidence would go into a report? | Tag nodes, select nodes, layered layout |

<table>
  <tr>
    <td width="50%"><img src="docs/media/step1-fold.webp" alt="Step 1: 353 payments fold into the three ransom wallets"><br><b>Step 1, the alert.</b> 353 payments from victims fan into three ransom wallets. One click folds every payer into the wallet it paid, with the engine's own motion.</td>
    <td width="50%"><img src="docs/media/step2-merge.webp" alt="Step 2: paying addresses merge into payers"><br><b>Step 2, who paid.</b> The common-input rule says addresses spent together belong to one payer. Merging by that key collapses them in place.</td>
  </tr>
  <tr>
    <td><img src="docs/media/step3-cashout.webp" alt="Step 3: the cash-out of 3 August 2017 played back minute by minute"><br><b>Step 3, the cash-out.</b> On 3 August 2017 the wallets were emptied in six transfers within an hour. The timeline plays them back by the minute.</td>
    <td><img src="docs/media/step4-trail.webp" alt="Step 4: the money trail grows from three to six hops"><br><b>Step 4, following the money.</b> Add hops and the trail grows in place: red ransom wallets, blue hops fading further out, violet services where the trail ends.</td>
  </tr>
</table>

Around the graph, the page adds light and motion straight in the engine: particles that run along each transfer in the money's direction, glowing and pulsing nodes, scanner rings drawn by a custom shader layer, routes lit in gold, and cards on bent leader lines that keep their place as the graph moves. Nodes wear Font Awesome icons: a lock on a ransom wallet, a bank on a service.

## Quick start

You need:

- **Node.js 20 or later**
- **The Google Cloud CLI** (`gcloud`), to sign in. [Install it](https://cloud.google.com/sdk/docs/install).
- **A Google Cloud project you can run BigQuery queries in.** See [Using your own Google account](#using-your-own-google-account) if you do not have one.
- **A desktop browser with WebGL**: Chrome, Edge, Firefox or Safari.

```sh
git clone <this repository> ransom-trail
cd ransom-trail

gcloud auth application-default login   # once: lets the app query BigQuery as you
npm install                              # also installs gl-mcp and the kineviz.gl engine
npm run build
npm start                                # http://127.0.0.1:8800
```

Open http://127.0.0.1:8800, pick the project to bill, and click **Open the case**. To switch projects later, click the project name in the top bar.

The app runs only on your computer: the server listens on 127.0.0.1 and refuses requests from other sites.

## Using your own Google account

Yes, anyone can run Ransom Trail with their own Google account. Nothing in it points at the authors' Google Cloud project, and no key or credential ships with it.

**Why it works for anyone.** The ledger is the public dataset `bigquery-public-data.crypto_bitcoin`, which Google hosts and any signed-in Google account can read. What a query needs is a project of your own to run in: BigQuery bills the bytes a query reads to the project that runs it, not to the project that holds the data.

**What you need in Google Cloud.**

1. A Google Cloud project. Create one at [console.cloud.google.com](https://console.cloud.google.com/projectcreate) if you have none.
2. The BigQuery API turned on in it. New projects usually have it on; if not, [turn it on here](https://console.cloud.google.com/apis/library/bigquery.googleapis.com).
3. Permission to run query jobs in it, for example the **BigQuery Job User** role (`roles/bigquery.jobUser`). The project's owner already has it.
4. A way to pay for queries: either a billing account linked to the project, or the [BigQuery sandbox](https://cloud.google.com/bigquery/docs/sandbox), which needs no billing account and includes 1 TB of queries a month for free. This case reads about 36 GB once. The authors have tested with a project that has billing.

**How you sign in.** `gcloud auth application-default login` opens Google's sign-in page in your browser and saves a credential for your account on your computer (Application Default Credentials). The app uses that credential to list the projects where you can use BigQuery and to run the queries. It never sees your password, and the credential stays on your computer.

**What leaves your computer.** Only the queries, sent from your computer to BigQuery under your account, and Google's sign-in. The answers are saved on your computer. Nothing goes to the authors or to Kineviz.

**To stop.** `gcloud auth application-default revoke` removes the credential.

**If you are in a company Google Workspace**, your administrator may limit which projects you can create or use, or turn off BigQuery. Pick a project where you have the role above, or use a personal Google account.

## What it costs

The whole case comes from two queries. Both are filtered by date, and the ledger is partitioned by day, so they read only the months they need.

| Query | Reads | Used by |
|---|---|---|
| Payments into the three ransom addresses, with who paid (11 May to 10 August 2017) | about 17 GB | every step |
| The money trail: a BigQuery script that follows the cash-out up to 8 hops over two weeks | about 19 GB | steps 3 to 8 |

- The first run reads about 36 GB, around 22 US cents at on-demand prices. BigQuery's free terabyte each month usually covers it.
- Answers are saved in `~/.ransom-trail/cache`, so nothing is billed again. The 2017 ledger never changes, so they never go stale.
- No single query may bill more than 40 GB; BigQuery refuses it instead.
- Before anything runs, the case log shows what each step would read, from free dry runs. BigQuery prices a multi-statement script at 0 bytes in a dry run, so for the trail the app shows the measured figure instead.
- The top bar shows what has been billed so far.

## How it is built: kineviz.gl and gl-mcp

```mermaid
flowchart LR
  BQ[(BigQuery<br/>crypto_bitcoin)] -- "SQL, as you" --> S
  subgraph S [Ransom Trail server, Node]
    C[8 case steps<br/>analysis in TypeScript] --> M[MCP client]
  end
  M -- "stdio: data_import, data_style,<br/>colorByProperty, mergeNodes, ..." --> G[gl-mcp]
  G -- WebSocket --> P[canvas page<br/>kineviz.gl engine]
  W[Web app, React] -- frames --> P
  W -- "light, motion, shader layer,<br/>cards: window.glApi" --> P
```

- **[kineviz.gl](https://gl.kineviz.com)** is the engine: it renders the graph on the GPU and runs the force and layered layouts, the timeline, merging and folding, path highlights and animations.
- **[gl-mcp](https://www.npmjs.com/package/@kineviz/gl-mcp)** wraps the engine in an MCP server with typed verbs. It serves the canvas page, holds the scene, and applies each verb to the live page. AI agents use it the same way.
- **The server** (`server/`) is gl-mcp's MCP client (`server/gl/bridge.ts`). It starts gl-mcp from its npm package, so nothing is downloaded at run time. Each step (`server/chapters/`) queries the ledger, builds nodes and edges, and draws them with verbs, for example:

  ```ts
  await canvas.draw(nodes, edges);                                   // data_import
  await canvas.run('data_style', { categories: { Wallet: { color: COLORS.ransom, size: 3.6 } } });
  await canvas.run('colorByProperty', { property: 'mark', mode: 'ordinal', colorMap });
  await canvas.run('setTimeline', { property: 'ts', target: 'edge', granularity: 'minute' });
  await canvas.run('mergeNodes', { category: 'Wallet', keys: ['owner'] });
  ```

- **The web app** (`web/`) frames gl-mcp's canvas page through the server (`server/gl/proxy.ts`), so one port is enough. Once a step is drawn, it adds effects with the engine's own API (`window.glApi`): edge flow, halos, ripples, path highlight and focus and context (`web/src/fx.ts`), a custom GLSL layer for the scanner rings (`web/src/layers.ts`), icons from an icon font (`web/src/icons.ts`), and cards placed on leader lines from node positions on screen (`web/src/Callouts.tsx`).

A few details that make the canvas feel calm:

- A new graph is never shown while its layout is still moving: the canvas fades out, waits for the layout to settle, frames the camera once and fades back in. Changes within a step (folding, merging, more hops, another route) happen in place, and the camera glides.
- The force layout runs flat by default, with stronger repulsion and weaker gravity and links than the engine's defaults, so large trails keep their nodes apart. The **2D / 3D** switch in the corner lays the graph out in space instead; right-drag turns it.
- The canvas is a dark stage (the engine's `midnight` theme) in both the light and dark page themes.

## Use gl-mcp with your own AI agent

The verbs that draw this case are the same ones an AI agent gets from gl-mcp. Add it to Claude Code with one command:

```sh
claude mcp add kineviz-gl -- npx -y @kineviz/gl-mcp --open
```

Any MCP client that starts a stdio server works the same way: the command is `npx -y @kineviz/gl-mcp`. Then ask in plain words, for example:

> Import transfers.csv from this folder as a graph: addresses as nodes, transfers as edges. Color the addresses by `risk`, size them by how much they received, find the most central addresses, and highlight the shortest path from address A to address B.

gl-mcp gives the agent a live canvas in your browser, typed verbs to import, style, analyse and lay out the graph, and presentations it can save or export as a single HTML file. The agent gets its own canvas, separate from Ransom Trail's. See the [gl-mcp manual](https://gl.kineviz.com/docs/manual/gl-mcp/) for the full list of verbs and more prompts.

To build an app like this one, start gl-mcp from code as `server/gl/bridge.ts` does, and call its verbs from your own logic.

## How the analysis works

- **The trail.** Each hop follows the outputs of the transfers already found to the transfers that spent them. The trail stops at a transfer with more than 20 inputs or outputs: exchanges and swap services pool many people's money this way, and past one, the ransom can't be told apart from everyone else's.
- **The common-input rule.** All addresses spent in one transaction are treated as one owner. This is a lead, not proof: services and CoinJoin wallets break the rule.
- **The haircut.** Each transfer passes on the share of ransom in what went into it. Amounts reaching services are estimates made this way.
- **Time.** All times are UTC, as the ledger records them.

The analysis code is in `server/chapters/` and is covered by unit tests in `tests/unit/`.

Ransom Trail is a teaching and demonstration tool. The heuristics it uses produce leads, not proof, and it names no person or business.

## Configuration

| Setting | Default | Meaning |
|---------|---------|---------|
| `PORT` | 8800 | The app and its API |
| `GL_BRIDGE_PORT` | 8802 | gl-mcp's own canvas port (the app proxies it) |
| `WEB_PORT` | 5180 | Vite dev server, `npm run dev` only |
| `RANSOM_TRAIL_CACHE` | `~/.ransom-trail/cache` | Where query answers are saved |

The server keeps one session: the billing project, the open step and the case log. Only one browser tab holds the canvas at a time; the newest tab takes it over.

## Development

```sh
npm run dev          # server with reload, and the Vite dev server: open http://127.0.0.1:5180
npm run typecheck
npm test             # unit tests: the common-input rule, the haircut, routes
```

The browser walk-through opens every step and saves screenshots. It needs the server running and takes over its canvas, so don't run it against an instance someone is using:

```sh
npx tsx tests/e2e/ui-smoke.ts <billing-project>
```

The animated screenshots in this README are recorded by `scripts/record-media.ts` (needs Google Chrome, ffmpeg and Python 3 with Pillow):

```sh
PORT=8810 GL_BRIDGE_PORT=8812 npm start
PORT=8810 npx tsx scripts/record-media.ts <billing-project>
```

## License

- **Ransom Trail** is released under the [MIT License](LICENSE).
- **gl-mcp** (`@kineviz/gl-mcp`) and **kineviz.gl**, the engine it runs in the canvas page, are Kineviz's. npm installs them; they are not part of this repository. From gl-mcp 0.13.0 they are free for noncommercial use only: any commercial use, including use by or for a business, needs a licence from Kineviz (licensing@kineviz.com). Keep the kineviz.gl mark and the Kineviz attribution the canvas shows. The `LICENSE` file in `node_modules/@kineviz/gl-mcp` has the full terms.
- **Font Awesome Free** icons (`@fortawesome/fontawesome-free`): icons under CC BY 4.0, font under the SIL OFL 1.1.
- **Data**: the Bitcoin ledger is public; the BigQuery copy is part of Google Cloud's public datasets. Queries run under your own account and your project's terms.
