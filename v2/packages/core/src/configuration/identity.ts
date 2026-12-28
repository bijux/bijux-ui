export interface SiteIdentity {
  siteUrl?: string;
  description?: string;
  author?: string;
  repositoryUrl?: string;
  repositoryName?: string;
  editPath?: string;
}

const text = (value: unknown, name: string, limit: number): string | undefined => {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !value.trim() || value.length > limit || /[\u0000-\u001f\u007f]/.test(value)) throw new Error(`${name} must be nonempty text`);
  return value;
};

function httpsUrl(value: unknown, name: string): string | undefined {
  const raw = text(value, name, 2048);
  if (raw === undefined) return undefined;
  if (raw.trim() !== raw || /[\\?#]/.test(raw)) throw new Error(`${name} must be an HTTPS URL without credentials, query or fragment`);
  const parts = /^https:\/\/([^/?#\\]+)(\/[^?#\\]*)?$/i.exec(raw);
  if (!parts) throw new Error(`${name} must have an explicit HTTPS authority`);
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error(`${name} must be an absolute HTTPS URL`); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error(`${name} must be an HTTPS URL without credentials, query or fragment`);
  if (url.pathname !== (parts[2] ?? '/')) throw new Error(`${name} path must not change during URL normalization`);
  return url.href;
}

/** Validate public site and source identity without resolving network resources. */
export function siteIdentity(value: unknown, basePath: string, label: string): SiteIdentity {
  if (value === undefined) return {};
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`${label} must be an object`);
  const data = value as Record<string, unknown>;
  if (Object.keys(data).some((key) => !['site_url', 'description', 'author', 'repository_url', 'repository_name', 'edit_path'].includes(key))) throw new Error(`${label} contains unsupported fields`);
  const siteUrl = httpsUrl(data.site_url, `${label}.site_url`);
  if (siteUrl !== undefined && new URL(siteUrl).pathname !== basePath) throw new Error(`${label}.site_url path must equal base_path`);
  const description = text(data.description, `${label}.description`, 500);
  const author = text(data.author, `${label}.author`, 200);
  const repositoryUrl = httpsUrl(data.repository_url, `${label}.repository_url`);
  const repositoryName = text(data.repository_name, `${label}.repository_name`, 200);
  const editPath = text(data.edit_path, `${label}.edit_path`, 1024);
  if ((repositoryName || editPath) && !repositoryUrl) throw new Error(`${label} repository name and edit path require repository_url`);
  if (editPath && (!/^(?:[A-Za-z0-9._~-]+\/)+$/.test(editPath) || editPath.split('/').some((part) => part === '.' || part === '..'))) throw new Error(`${label}.edit_path must be a relative directory without traversal`);
  return { ...(siteUrl === undefined ? {} : { siteUrl }), ...(description === undefined ? {} : { description }),
    ...(author === undefined ? {} : { author }), ...(repositoryUrl === undefined ? {} : { repositoryUrl }),
    ...(repositoryName === undefined ? {} : { repositoryName }), ...(editPath === undefined ? {} : { editPath }) };
}
