import { NextResponse, type NextRequest } from 'next/server';

export function proxy(request: NextRequest) {
  if (request.nextUrl.pathname === '/mockups' || request.nextUrl.pathname.startsWith('/mockups/')) {
    return new NextResponse(null, { status: 404 });
  }
  const nonce = crypto.randomUUID().replaceAll('-', '');
  const development = process.env.NODE_ENV === 'development';
  const policy = ["default-src 'none'", `script-src 'self' 'nonce-${nonce}'${development ? " 'unsafe-eval'" : ''}`, "style-src 'self' 'unsafe-inline'", "font-src 'self'", "img-src 'self' data:", `connect-src 'self'${development ? ' ws: wss:' : ''}`, "base-uri 'none'", "frame-ancestors 'none'", "form-action 'self'"].join('; ');
  const headers = new Headers(request.headers);
  headers.set('Content-Security-Policy', policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('Content-Security-Policy', policy);
  return response;
}

// Only HTML needs a per-request nonce. Do not proxy art, APIs or framework assets.
export const config = { matcher: ['/', '/designer/:path*', '/drafts/:path*', '/rooms/:path*', '/variants/:path*', '/mockups/:path*'] };
