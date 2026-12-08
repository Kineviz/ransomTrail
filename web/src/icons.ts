import solidFont from '@fortawesome/fontawesome-free/webfonts/fa-solid-900.woff2?url';
import type { GlApi } from './fx';

/**
 * Icons on the nodes, from Font Awesome Free's solid face (SIL OFL 1.1 font, CC BY 4.0 icons).
 *
 * The engine draws icons from an SDF atlas of any icon font it is given. The canvas page does not
 * pass one, so the page hands the font to the engine's own atlas once the engine is up: icon names
 * are then "rt:<name>", and a node whose icon is set shows it over its fill.
 */
const FONT = 'rt';

/** The glyphs the app uses, by Font Awesome name. */
const GLYPHS: Record<string, number> = {
  lock: 0xf023, // a ransom wallet: the money the files were held for
  user: 0xf007, // a victim who paid
  wallet: 0xf555, // any other address
  'building-columns': 0xf19c, // a service: an exchange or other business
  'money-bill-transfer': 0xe528, // a cash-out
  coins: 0xf51e, // other money mixed into the trail
  'right-left': 0xf362, // a transfer
  'user-secret': 0xf21b, // addresses merged into one owner
};

/** Which icon a node wears: by what the step says it is, else by its kind. */
export function iconFor(category: string, p: Record<string, unknown>): string | undefined {
  const role = typeof p.role === 'string' ? p.role : '';
  if (/^ransom wallet/i.test(role)) return 'lock';
  if (/^service/i.test(role)) return 'building-columns';
  if (/^cash-out/i.test(role)) return 'money-bill-transfer';
  if (/^other money/i.test(role)) return 'coins';
  if (category === 'Payer' || /^payer/i.test(role)) return 'user';
  if (category === 'Transfer') return 'right-left';
  if (category === 'Wallet') return 'wallet';
  return undefined;
}

interface IconAtlas {
  loadFont(font: { name: string; url: string; fontFamily: string; fontWeight?: string; glyphMap: Record<string, number> }): Promise<void>;
  hasFonts(): boolean;
  getIconRenderInfo(name: string): unknown;
}

type IconApi = GlApi & {
  _collectWired?: { _txCtx?: { iconAtlasManager?: IconAtlas | null } };
  style: GlApi['style'] & { setNodeIcon?: (id: string, name: string | null) => void };
};

/** The engine's icon atlas: not part of the public API, so found where this engine keeps it. */
function atlas(api: GlApi): IconAtlas | undefined {
  const known = (api as IconApi)._collectWired?._txCtx?.iconAtlasManager;
  if (known && typeof known.loadFont === 'function') return known;
  return undefined;
}

const loaded = new WeakSet<IconAtlas>();

/** Give the engine the icon font, once per engine. Resolves false when the engine has no atlas. */
export async function loadIcons(api: GlApi, pageUrl: string): Promise<boolean> {
  const a = atlas(api);
  if (!a) return false;
  if (loaded.has(a) || a.getIconRenderInfo(`${FONT}:lock`)) return true;
  await a.loadFont({
    name: FONT,
    url: new URL(solidFont, pageUrl).href,
    fontFamily: 'Ransom Trail Icons',
    fontWeight: '900',
    glyphMap: GLYPHS,
  });
  loaded.add(a);
  return Boolean(a.getIconRenderInfo(`${FONT}:lock`));
}

/** Put an icon on every node the step drew. */
export function applyIcons(api: GlApi) {
  const set = (api as IconApi).style.setNodeIcon;
  if (!set) return;
  for (const n of api.nodes.getAll()) {
    const icon = iconFor(n.category ?? '', n.properties ?? {});
    if (icon) set.call(api.style, n.id, `${FONT}:${icon}`);
  }
}
