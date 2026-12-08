import { getLocale, getTranslations } from 'next-intl/server'
import { NotFoundView } from '@/components/layout/NotFoundView'

// Task 1109: the not-found page of the site, inside the site layout (header and footer), in the language of the request. It takes no props (Next's convention)
// and reads only the language and the messages, never the requested address.
export default async function SiteNotFound() {
  const locale = await getLocale()
  const t = await getTranslations()
  const title = t('not_found.title')
  return (
    <NotFoundView
      homeHref={`/${locale}`}
      homeLabel={t('nav.home')}
      currentLabel={title}
      breadcrumbAriaLabel={t('common.aria_breadcrumb')}
      title={title}
      description={t('not_found.text')}
      actionLabel={t('not_found.home_action')}
    />
  )
}
