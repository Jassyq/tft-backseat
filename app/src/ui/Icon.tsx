import { useState } from 'react'

type Props = {
  src: string
  name: string
  /** Champion cost (1-5) colours the border; omit for items. */
  cost?: number
  size?: 'lg' | 'sm'
  /** Shown faded with a dashed border: something the comp needs that you do not have. */
  missing?: boolean
  badge?: string | number
  caption?: React.ReactNode
}

/** A square game icon with a text fallback when the picture is missing. */
export default function Icon({ src, name, cost, size = 'lg', missing, badge, caption }: Props) {
  const [broken, setBroken] = useState(false)
  return (
    <span className={`icon ${size} ${missing ? 'missing' : ''}`} title={name}>
      <span className={`pic ${cost ? `cost${cost}` : 'item'}`}>
        {broken ? (
          <span className="fallback">{name.slice(0, 2)}</span>
        ) : (
          <img src={src} alt={name} loading="lazy" width={size === 'lg' ? 44 : 32} height={size === 'lg' ? 44 : 32} onError={() => setBroken(true)} />
        )}
        {badge !== undefined && <span className="badge">{badge}</span>}
      </span>
      {caption !== undefined && <span className="cap">{caption}</span>}
    </span>
  )
}
