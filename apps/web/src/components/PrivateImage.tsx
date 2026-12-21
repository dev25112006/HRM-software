'use client';

import { useEffect, useState } from 'react';
import { apiFetch, resolveApiRequestPath } from '@/lib/http';

export function PrivateImage({ src, alt = '', className = '' }: { src: string; alt?: string; className?: string }) {
  const [image, setImage] = useState('');
  useEffect(() => {
    let active = true; let objectUrl = '';
    const path = resolveApiRequestPath(src);
    if (!path) { setImage(src); return () => { active = false; }; }
    void apiFetch(path).then(async (response) => { if (!response.ok) return; objectUrl = URL.createObjectURL(await response.blob()); if (active) setImage(objectUrl); }).catch(() => {});
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [src]);
  return image ? <img src={image} alt={alt} className={className} /> : null;
}
