import { siteSettings } from '../../configuration/settings.js';
import { discoverContent } from '../../content/discovery.js';
import { buildVerifiedStarlight, checkVerifiedStarlight } from './verified.js';
import type { buildStarlight } from './build.js';

type Input = Parameters<typeof buildStarlight>[0];
type Options = { logo?: string; preview?: Input['preview'] };

/** Read the ordinary declarative authority and discover its admitted source. */
async function projectInput(project: string, options: Options): Promise<Input> {
  const settings = await siteSettings(project);
  if (Object.keys(settings.identity).length || settings.legacySources.length) throw new Error('Starlight source and site identity mapping is not yet available');
  const source = await discoverContent(project, settings.source, settings.scope);
  if (source.videos.length || source.captions.length) throw new Error('Starlight media support is not yet available');
  return { title: settings.title, basePath: settings.basePath, documents: source.documents, images: source.images,
    navigation: settings.navigation, redirects: settings.redirects, scope: settings.scope,
    ...(options.logo === undefined ? {} : { logo: options.logo }), ...(options.preview === undefined ? {} : { preview: options.preview }) };
}

/** Build from the same native configuration and source admission as the public product. */
export async function buildStarlightProject(project: string, output: string, options: Options = {}): Promise<void> {
  await buildVerifiedStarlight(() => projectInput(project, options), project, output);
}

/** Rediscover source and verify against an independent adapter rebuild. */
export async function checkStarlightProject(project: string, output: string, options: Options = {}): Promise<void> {
  await checkVerifiedStarlight(() => projectInput(project, options), project, output);
}
