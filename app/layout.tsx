import type { Metadata } from 'next'
import { Geist, Geist_Mono, Inter } from 'next/font/google'
import { Analytics } from '@vercel/analytics/next'
import './globals.css'
import { Providers } from "@/components/providers";
import LayoutWrapper from "@/components/layout-wrapper";
import { UpdateBanner } from "@/components/update-banner";
import { Toaster } from 'sonner'

const _geist = Geist({ subsets: ["latin"] });
const _geistMono = Geist_Mono({ subsets: ["latin"] });
// Scoped to the nav chrome (sidebar/topbar/footer) only — see CLAUDE.md batch-1 note.
const _inter = Inter({ subsets: ["latin"], variable: "--font-inter" });

export const metadata: Metadata = {
  title: 'Purchase App',
  description: 'Purchase App',
  generator: 'v0.app',
  icons: {
    icon: '/divine-logo.svg',
  },
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en">
      <body className={`font-sans antialiased ${_inter.variable}`}>
        <Providers>
          <LayoutWrapper>
            {children}
          </LayoutWrapper>
          <Toaster position="bottom-right" />
        </Providers>
        <UpdateBanner />
        <Analytics />
      </body>
    </html>
  )
}
