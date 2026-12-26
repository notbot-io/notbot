import './brand.css';
export function BrandMark({ small = false, hero = false }: { small?: boolean; hero?: boolean }) {
  return (
    <span
      className={`brand-glyph${small ? ' brand-glyph-small' : ''}${hero ? ' brand-glyph-hero' : ''}`}
      aria-hidden="true"
    >
      <img
        src="/mascot/default.png"
        alt=""
        draggable={false}
        onError={(event) => {
          if (!event.currentTarget.src.endsWith('/notbot-mark.png'))
            event.currentTarget.src = '/notbot-mark.png';
        }}
      />
    </span>
  );
}
