import { NextResponse } from 'next/server'
import { integrationOpenApi } from '@/lib/integrations/openapi'
export const dynamic = 'force-dynamic'
export async function GET() {
  return NextResponse.json(integrationOpenApi(), { headers: { 'Cache-Control': 'no-store' } })
}
