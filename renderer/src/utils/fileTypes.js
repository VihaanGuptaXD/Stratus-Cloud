const EXT = {
  image: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'heic', 'avif', 'tiff'],
  video: ['mp4', 'mov', 'mkv', 'avi', 'webm'],
  audio: ['mp3', 'wav', 'flac', 'm4a', 'aac', 'ogg'],
  pdf: ['pdf'],
  doc: ['doc', 'docx', 'rtf', 'pages', 'odt'],
  text: ['txt', 'md'],
  sheet: ['xls', 'xlsx', 'csv', 'numbers'],
  slides: ['ppt', 'pptx', 'key'],
  code: ['js', 'ts', 'tsx', 'jsx', 'json', 'py', 'html', 'css', 'sql', 'sh', 'yml', 'yaml', 'go', 'rs'],
  archive: ['zip', 'rar', '7z', 'tar', 'gz', 'tgz'],
};
const EXT_LOOKUP = Object.fromEntries(Object.entries(EXT).flatMap(([type, list]) => list.map((e) => [e, type])));

export const TYPES = {
  folder: { label: 'Folder', icon: 'folder', color: 'var(--k-folder)' },
  image: { label: 'Image', icon: 'image', color: 'var(--k-image)' },
  video: { label: 'Video', icon: 'video', color: 'var(--k-video)' },
  audio: { label: 'Audio', icon: 'music', color: 'var(--k-audio)' },
  pdf: { label: 'PDF document', icon: 'doc', color: 'var(--k-pdf)' },
  doc: { label: 'Document', icon: 'doc', color: 'var(--k-doc)' },
  text: { label: 'Plain text', icon: 'doc', color: 'var(--k-doc)' },
  sheet: { label: 'Spreadsheet', icon: 'sheet', color: 'var(--k-sheet)' },
  slides: { label: 'Presentation', icon: 'slides', color: 'var(--k-slides)' },
  code: { label: 'Source code', icon: 'code', color: 'var(--k-code)' },
  archive: { label: 'Archive', icon: 'archive', color: 'var(--k-archive)' },
  other: { label: 'File', icon: 'file', color: 'var(--k-other)' },
};

export const extOf = (name) => (name.includes('.') ? name.split('.').pop().toLowerCase() : '');
export const typeOf = (node) => (node.type === 'folder' ? 'folder' : EXT_LOOKUP[extOf(node.name)] || 'other');
export const typeInfo = (node) => TYPES[typeOf(node)];

export const FILTERS = [
  { id: 'all', label: 'All items', icon: 'layers' },
  { id: 'folder', label: 'Folders', icon: 'folder' },
  { id: 'documents', label: 'Documents', icon: 'doc', types: ['doc', 'pdf', 'text', 'sheet', 'slides'] },
  { id: 'image', label: 'Images', icon: 'image', types: ['image'] },
  { id: 'video', label: 'Videos', icon: 'video', types: ['video'] },
  { id: 'audio', label: 'Audio', icon: 'music', types: ['audio'] },
  { id: 'code', label: 'Code', icon: 'code', types: ['code'] },
  { id: 'archive', label: 'Archives', icon: 'archive', types: ['archive'] },
];

export function matchesFilter(node, filterId) {
  if (filterId === 'all') return true;
  if (filterId === 'folder') return node.type === 'folder';
  const f = FILTERS.find((x) => x.id === filterId);
  return node.type === 'file' && !!f?.types?.includes(typeOf(node));
}

/** Storage breakdown categories (used by the usage meter). */
export const USAGE_CATEGORIES = [
  { id: 'image', label: 'Images', color: 'var(--k-image)' },
  { id: 'video', label: 'Videos', color: 'var(--k-video)' },
  { id: 'audio', label: 'Audio', color: 'var(--k-audio)' },
  { id: 'doc', label: 'Documents', color: 'var(--k-doc)' },
  { id: 'other', label: 'Other', color: 'var(--k-archive)' },
];
export function usageCategory(type) {
  if (type === 'image' || type === 'video' || type === 'audio') return type;
  if (['doc', 'pdf', 'text', 'sheet', 'slides'].includes(type)) return 'doc';
  return 'other';
}


/** Extension to print on the icon of a file that has no visual preview. */
export const extBadge = (node) => {
  if (node.type === 'folder' || node.thumbUrl || ['text', 'code'].includes(typeOf(node))) return '';
  return extOf(node.name).replace(/[^a-z0-9]/g, '').slice(0, 4).toUpperCase();
};
