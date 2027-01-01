/**
 * BaseEmail — shared layout for all Lero.al transactional emails.
 *
 * Implements the approved design reference (tasks/Epics/Epic_D_email_design_reference.html):
 * top 3px coral strip, the admin's logo (the word "Lero.al" without one), content slot, footer.
 * The sender reads the logo (`getLetterLogoUrl`) and passes it as `logoUrl` (Task 1277).
 *
 * Brand accent is sourced from src/design-system/brand.ts (Task 661 single source of
 * truth) — BRAND_ACCENT = BRAND_PRIMARY (#EC5447), BRAND_AA = BRAND_HOVER (#BD4339,
 * WCAG AA on smaller body text). Editing brand.ts and rebuilding propagates here.
 */
import {
  Html,
  Head,
  Body,
  Container,
  Section,
  Text,
  Link,
  Img,
  Preview,
  Hr,
} from 'react-email'
import * as React from 'react'
import { BRAND_PRIMARY, BRAND_HOVER } from '@/design-system/brand'
import { LETTER_LABELS, LETTER_LINKS, LETTER_MUTED } from './letterParts'

export const BRAND_ACCENT = BRAND_PRIMARY
export const BRAND_AA = BRAND_HOVER

interface BaseEmailProps {
  preview?: string
  locale?: string
  logoUrl?: string | null
  children: React.ReactNode
}

export function BaseEmail({ preview, locale = 'sq', logoUrl, children }: BaseEmailProps) {
  return (
    <Html lang={locale}>
      <Head>
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
      </Head>
      {preview && <Preview>{preview}</Preview>}
      <Body style={body}>
        <Container style={container}>
          {/* 3px coral accent strip */}
          <Section style={strip} />

          {/* Logo header */}
          <Section style={logoSection}>
            <Link href={LETTER_LINKS.home} style={wordmark}>
              {logoUrl ? (
                <Img src={logoUrl} alt="Lero.al" height={28} style={logoImage} />
              ) : (
                <>
                  Lero<span style={{ color: BRAND_ACCENT }}>.al</span>
                </>
              )}
            </Link>
          </Section>

          {/* Content slot — wraps template-specific sections */}
          {children}

          {/* Footer */}
          <Hr style={{ borderColor: '#f0f0f0', margin: 0 }} />
          <Section style={footerSection}>
            <Text style={footerBrand}>
              Lero<span style={{ color: BRAND_ACCENT }}>.al</span>
            </Text>
            <Text style={footerSub}>Tregu kryesor i pasurive të paluajtshme në Shqipëri</Text>
            <Text style={footerLinks}>
              <Link href={LETTER_LINKS.contact} style={footerLink}>{LETTER_LABELS.contact}</Link>
              <span style={{ color: '#d4d4d8' }}>&nbsp;·</span>{' '}
              <Link href={LETTER_LINKS.privacy} style={footerLink}>{LETTER_LABELS.privacy}</Link>
              <span style={{ color: '#d4d4d8' }}>&nbsp;·</span>{' '}
              ©&nbsp;{new Date().getFullYear()}&nbsp;<Link href={LETTER_LINKS.home} style={footerLink}>Lero.al</Link>
            </Text>
          </Section>
        </Container>
      </Body>
    </Html>
  )
}

// ── Styles ────────────────────────────────────────────────────────────────────

const body: React.CSSProperties = {
  margin: 0,
  padding: '32px 16px',
  backgroundColor: '#f4f4f5',
  fontFamily: "-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif",
}

const container: React.CSSProperties = {
  maxWidth: 600,
  margin: '0 auto',
  backgroundColor: '#ffffff',
  border: '1px solid #ececec',
  borderRadius: 14,
  overflow: 'hidden',
}

const strip: React.CSSProperties = {
  height: 3,
  backgroundColor: BRAND_ACCENT,
  padding: 0,
  margin: 0,
}

const logoSection: React.CSSProperties = {
  padding: '38px 48px 0',
}

// the height of the logo in the site's header, its width by its own proportions
const logoImage: React.CSSProperties = {
  width: 'auto',
  height: 28,
  maxWidth: '100%',
  objectFit: 'contain',
  objectPosition: 'left',
}

const wordmark: React.CSSProperties = {
  fontSize: 17,
  fontWeight: 500,
  letterSpacing: '-0.2px',
  color: '#18181b',
}

const footerSection: React.CSSProperties = {
  padding: '24px 48px 36px',
  backgroundColor: '#fafafa',
}

const footerBrand: React.CSSProperties = {
  fontSize: 13,
  fontWeight: 500,
  color: '#3f3f46',
  margin: 0,
}

const footerSub: React.CSSProperties = {
  fontSize: 12,
  lineHeight: '1.6',
  color: LETTER_MUTED,
  margin: '4px 0 0',
}

const footerLinks: React.CSSProperties = {
  fontSize: 12,
  lineHeight: '1.6',
  color: LETTER_MUTED,
  margin: '14px 0 0',
}

const footerLink: React.CSSProperties = {
  color: LETTER_MUTED,
  textDecoration: 'underline',
}