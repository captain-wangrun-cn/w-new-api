/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { Loader2, ShieldCheck, TriangleAlert } from 'lucide-react'
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { toIntlLocale } from '@/i18n/languages'
import { cn } from '@/lib/utils'

const ALIYUN_CAPTCHA_SDK_URL =
  'https://o.alicdn.com/captcha-frontend/aliyunCaptcha/AliyunCaptcha.js'

/** Aliyun accepts the param once and only shortly after it was produced (VerifyCode F008, F019). */
const VERIFICATION_VALIDITY_MS = 80_000
/** The SDK asks for two seconds between loading and the first verification. */
const INIT_SETTLE_MS = 2_000
/** Aliyun forgets an initialization after 20 minutes (VerifyCode F014), so start a new one earlier. */
const INIT_STALE_AFTER_MS = 15 * 60_000

interface AliyunCaptchaInitOptions {
  SceneId: string
  region: string
  prefix: string
  mode: 'popup' | 'embed'
  element: string
  button: string
  language: string
  slideStyle: { width: number; height: number }
  success: (captchaVerifyParam: string) => void
  fail: (result: unknown) => void
  getInstance: (instance: unknown) => void
  onError: (error: { code?: string; msg?: string }) => void
  onClose: (reason: string) => void
}

declare global {
  interface Window {
    /** The SDK reads it while loading: the instance and the region it belongs to. */
    AliyunCaptchaConfig?: { region: string; prefix: string }
    initAliyunCaptcha?: (
      options: AliyunCaptchaInitOptions
    ) => void | Promise<void>
  }
}

// Aliyun language codes of the interface languages other than Chinese.
const ALIYUN_CAPTCHA_LANGUAGES = new Set(['en', 'fr', 'ru', 'ja', 'vi'])

/** Aliyun answers a language it does not offer with Chinese copy. */
function getAliyunCaptchaLanguage(language?: string): string {
  const locale = toIntlLocale(language)
  if (!locale) return 'cn'
  const [base, region] = locale.split('-')
  const lowered = base.toLowerCase()
  if (lowered === 'zh') {
    return region && /tw|hant/i.test(region) ? 'tw' : 'cn'
  }
  return ALIYUN_CAPTCHA_LANGUAGES.has(lowered) ? lowered : 'cn'
}

// The SDK reads window.AliyunCaptchaConfig while it loads and must be loaded
// once per page, so every caller awaits the same promise.
let aliyunCaptchaSdk: Promise<void> | null = null

function loadAliyunCaptchaSdk(region: string, prefix: string): Promise<void> {
  if (aliyunCaptchaSdk) return aliyunCaptchaSdk
  window.AliyunCaptchaConfig = { region, prefix }
  const loading = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = ALIYUN_CAPTCHA_SDK_URL
    script.async = true
    script.addEventListener('load', () => {
      if (typeof window.initAliyunCaptcha === 'function') {
        resolve()
      } else {
        reject(
          new Error('The Aliyun Captcha SDK did not define initAliyunCaptcha')
        )
      }
    })
    script.addEventListener('error', () => {
      reject(new Error('The Aliyun Captcha SDK failed to load'))
    })
    document.head.appendChild(script)
  })
  // A failed load is not final: the next attempt loads the script again.
  aliyunCaptchaSdk = loading.catch((error: unknown) => {
    aliyunCaptchaSdk = null
    throw error
  })
  return aliyunCaptchaSdk
}

type AliyunCaptchaState = 'loading' | 'ready' | 'verified' | 'error'

interface AliyunCaptchaProps {
  region: string
  prefix: string
  sceneId: string
  /** Receives the param the server verifies. It is valid once and only for a short time. */
  onVerify: (captchaVerifyParam: string) => void
  /** The param expired; the user has to verify again. */
  onExpire?: () => void
  className?: string
}

const captchaBoxClassName =
  'border-input flex min-h-9 w-full items-center gap-2 rounded-lg border px-3 py-2 text-sm'

/**
 * Aliyun Captcha 2.0 in popup mode. The SDK opens its challenge when the
 * trigger is clicked, or verifies silently for a traceless scene, and hands
 * the param of a passed challenge to onVerify. The SDK has no destroy method:
 * a new verification starts by initializing it again.
 */
export function AliyunCaptcha(props: AliyunCaptchaProps) {
  const { t, i18n } = useTranslation()
  // The SDK locates its elements through ID selectors, so each instance needs its own.
  const instanceKey = useId().replaceAll(/[^a-zA-Z0-9_-]/g, '')
  const elementId = `aliyun-captcha-element-${instanceKey}`
  const buttonId = `aliyun-captcha-button-${instanceKey}`
  const [state, setState] = useState<AliyunCaptchaState>('loading')
  // A new value initializes the SDK again.
  const [initAttempt, setInitAttempt] = useState(0)
  const initializedAt = useRef(0)
  const failed = useRef(false)
  const language = getAliyunCaptchaLanguage(
    i18n.resolvedLanguage || i18n.language
  )

  const handleVerify = useEffectEvent((captchaVerifyParam: string) => {
    props.onVerify(captchaVerifyParam)
  })
  const handleExpire = useEffectEvent(() => {
    props.onExpire?.()
  })

  const restart = useCallback(() => {
    failed.current = false
    setState('loading')
    setInitAttempt((attempt) => attempt + 1)
  }, [])

  useEffect(() => {
    let cancelled = false
    let settleTimer: ReturnType<typeof setTimeout> | undefined
    let expiryTimer: ReturnType<typeof setTimeout> | undefined
    const startedAt = Date.now()
    const trigger = document.querySelector(`#${buttonId}`)

    // Capture phase runs before the SDK's own click handler, which gets no
    // chance to start an attempt that cannot lead to a verification.
    const guardClick = (event: Event) => {
      const stale =
        initializedAt.current > 0 &&
        Date.now() - initializedAt.current > INIT_STALE_AFTER_MS
      if (!failed.current && !stale) return
      event.preventDefault()
      event.stopImmediatePropagation()
      restart()
    }
    trigger?.addEventListener('click', guardClick, { capture: true })

    const initialize = async () => {
      try {
        await loadAliyunCaptchaSdk(props.region, props.prefix)
        if (cancelled) return
        await window.initAliyunCaptcha?.({
          SceneId: props.sceneId,
          region: props.region,
          prefix: props.prefix,
          mode: 'popup',
          element: `#${elementId}`,
          button: `#${buttonId}`,
          language,
          slideStyle: { width: 360, height: 40 },
          success: (captchaVerifyParam: string) => {
            if (cancelled) return
            failed.current = false
            setState('verified')
            handleVerify(captchaVerifyParam)
            expiryTimer = setTimeout(() => {
              if (cancelled) return
              handleExpire()
              restart()
            }, VERIFICATION_VALIDITY_MS)
          },
          // Within the validity period the SDK refreshes the challenge itself.
          fail: () => {
            failed.current = true
          },
          getInstance: () => {
            initializedAt.current = Date.now()
            settleTimer = setTimeout(
              () => {
                if (!cancelled) setState('ready')
              },
              Math.max(0, INIT_SETTLE_MS - (Date.now() - startedAt))
            )
          },
          onError: () => {
            if (!cancelled) setState('error')
          },
          onClose: (reason: string) => {
            // A dismissed dialog after a failed attempt leaves nothing to resume.
            if (!cancelled && failed.current && reason === 'userDismiss') {
              restart()
            }
          },
        })
      } catch {
        if (!cancelled) setState('error')
      }
    }
    void initialize()

    return () => {
      cancelled = true
      trigger?.removeEventListener('click', guardClick, { capture: true })
      clearTimeout(settleTimer)
      clearTimeout(expiryTimer)
    }
  }, [
    buttonId,
    elementId,
    initAttempt,
    language,
    props.prefix,
    props.region,
    props.sceneId,
    restart,
  ])

  let content: ReactNode
  if (state === 'error') {
    content = (
      <div role='alert' className={cn(captchaBoxClassName, 'text-destructive')}>
        <TriangleAlert className='size-4 shrink-0' aria-hidden='true' />
        <span className='flex-1'>
          {t('Human verification failed to load.')}
        </span>
        <Button type='button' variant='outline' size='sm' onClick={restart}>
          {t('Retry')}
        </Button>
      </div>
    )
  } else {
    let label = t('Click to complete human verification')
    let icon = <ShieldCheck className='size-4 shrink-0' aria-hidden='true' />
    let tone: string | undefined
    if (state === 'loading') {
      label = t('Initializing human verification...')
      icon = (
        <Loader2 className='size-4 shrink-0 animate-spin' aria-hidden='true' />
      )
    } else if (state === 'verified') {
      label = t('Verification passed')
      tone = 'text-emerald-600 dark:text-emerald-400'
    }
    content = (
      <button
        type='button'
        id={buttonId}
        className={cn(
          captchaBoxClassName,
          'justify-center font-medium',
          tone,
          state === 'ready' && 'hover:bg-accent cursor-pointer',
          state !== 'ready' && 'cursor-default'
        )}
        disabled={state !== 'ready'}
        aria-busy={state === 'loading'}
      >
        {icon}
        {label}
      </button>
    )
  }

  return (
    <div className={cn('space-y-1', props.className)}>
      {content}
      {/* The SDK renders its challenge into this element. */}
      <div id={elementId} />
    </div>
  )
}
