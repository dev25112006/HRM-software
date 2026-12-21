import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'People Pilot HRM & Payroll',
    short_name: 'People Pilot',
    description: 'People Pilot human resource management and payroll platform.',
    start_url: '/',
    display: 'standalone',
    background_color: '#061D3B',
    theme_color: '#061D3B',
    icons: [
      {
        src: '/brand/app-icon-christmas-192.png',
        sizes: '192x192',
        type: 'image/png',
      },
      {
        src: '/brand/app-icon-christmas-512.png',
        sizes: '512x512',
        type: 'image/png',
      },
    ],
  };
}
