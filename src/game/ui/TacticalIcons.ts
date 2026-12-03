/**
 * Crisp inline SVG tactical shooter control icons inspired by PUBG Mobile / CoD Mobile HUDs.
 * Shared across both the Phone-as-Controller Gamepad and Mobile/Tablet Touch Controls.
 */
export const TACTICAL_ICONS = {
  /** Large diagonal tactical rifle cartridge (Fire button) */
  bulletFire: `
    <svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <g transform="rotate(-42 32 32)">
        <path d="M27 46 L27 24 C27 17 30 11 32 8 C34 11 37 17 37 24 L37 46 Z" fill="currentColor" opacity="0.92"/>
        <rect x="25.5" y="47.5" width="13" height="3.2" rx="1" fill="currentColor" opacity="0.85"/>
        <rect x="26.5" y="52" width="11" height="4" rx="1.2" fill="currentColor" opacity="0.95"/>
        <line x1="27" y1="26" x2="37" y2="26" stroke="#0b1220" stroke-width="2"/>
        <line x1="27" y1="43" x2="37" y2="43" stroke="#0b1220" stroke-width="1.8"/>
      </g>
    </svg>
  `,

  /** Tactical precision scope crosshair reticle (ADS button) */
  scopeAds: `
    <svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <circle cx="32" cy="32" r="20" stroke="currentColor" stroke-width="3.2"/>
      <circle cx="32" cy="32" r="11" stroke="currentColor" stroke-width="1.6" stroke-dasharray="3 3" opacity="0.65"/>
      <circle cx="32" cy="32" r="2.8" fill="currentColor"/>
      <line x1="32" y1="6" x2="32" y2="20" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
      <line x1="32" y1="44" x2="32" y2="58" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
      <line x1="6" y1="32" x2="20" y2="32" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
      <line x1="44" y1="32" x2="58" y2="32" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
    </svg>
  `,

  /** Running tactical operator (Sprint lock indicator above left stick) */
  sprintRunner: `
    <svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <circle cx="28" cy="10" r="4" fill="currentColor"/>
      <path d="M25 16 L19 25 L25 29 L23 39 M19 25 L12 33 M24 18 L32 21 L36 16 M23 18 L15 20 L12 24"
            stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  `,

  /** Jumping / vaulting soldier silhouette (Jump / Jet-Boost button) */
  jumpSoldier: `
    <svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <circle cx="24" cy="9" r="3.8" fill="currentColor"/>
      <path d="M23 15 L21 25 L29 29 L33 38 M21 25 L14 31 L16 39 M22 17 L31 15 L36 19 M21 17 L14 21"
            stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M10 42 L38 42" stroke="currentColor" stroke-width="2" stroke-dasharray="4 4" opacity="0.5"/>
    </svg>
  `,

  /** Kneeling tactical operator aiming rifle (Crouch button) */
  crouchSoldier: `
    <svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <circle cx="25" cy="13" r="3.6" fill="currentColor"/>
      <path d="M24 19 L24 28 L31 32 L31 39 M24 28 L17 33 L18 39"
            stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M24 21 L14 21 L8 21" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/>
      <path d="M18 21 L22 25" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>
    </svg>
  `,

  /** Twin bullets inside circular reload arrows (Reload button) */
  reloadBullets: `
    <svg viewBox="0 0 56 56" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M44 22 A17 17 0 0 0 13 18" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
      <polygon points="46,24 46,15 39,21" fill="currentColor"/>
      <path d="M12 34 A17 17 0 0 0 43 38" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
      <polygon points="10,32 10,41 17,35" fill="currentColor"/>
      <g transform="rotate(-38 28 28)">
        <path d="M21 35 L21 23 C21 20 22.5 18 24 17 C25.5 18 27 20 27 23 L27 35 Z" fill="currentColor"/>
        <path d="M29 37 L29 25 C29 22 30.5 20 32 19 C33.5 20 35 22 35 25 L35 37 Z" fill="currentColor"/>
      </g>
    </svg>
  `,

  /** Tactical Energy Power Core / Ability Bolt (Power button) */
  powerAbility: `
    <svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <polygon points="26,6 11,27 23,27 20,42 37,20 25,20" fill="currentColor"/>
    </svg>
  `,

  /** Tactical Combat Knife (Melee button) */
  meleeKnife: `
    <svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <g transform="rotate(-42 24 24)">
        <path d="M21 27 L21 10 C21 7 24 5 26 7 L27 27 Z" fill="currentColor"/>
        <rect x="17" y="27" width="14" height="3.2" rx="1.2" fill="currentColor"/>
        <rect x="21.5" y="30.5" width="5" height="10" rx="2" fill="currentColor" opacity="0.88"/>
      </g>
    </svg>
  `,

  /** Weapon switch / cycle dual-arrow icon */
  weaponCycle: `
    <svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M12 18 H34 L29 13 M36 30 H14 L19 35" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  `,

  /** Assault Rifle M4A1 silhouette */
  weaponRifle: `
    <svg viewBox="0 0 72 26" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M4 11 H14 L18 9 H35 V7 H43 V9 H55 V10.5 H68 V12.5 H55 V14 H44 L46 22 H41 L38 14 H28 L25 21 H21 L23 14 H14 L10 18 H4 Z" fill="currentColor"/>
    </svg>
  `,

  /** Compact SMG MP7 silhouette */
  weaponSmg: `
    <svg viewBox="0 0 72 26" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M14 10 H48 V11.5 H62 V13.5 H48 V15 H40 L39 21 H35 L35.5 15 H27 L25 23 H21 L22.5 15 H14 Z" fill="currentColor"/>
    </svg>
  `,

  /** Tactical Shotgun M870 silhouette */
  weaponShotgun: `
    <svg viewBox="0 0 72 26" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M4 13 L16 11 H66 V13 H48 V15.5 H35 V14 H24 L18 19 H12 L15 14 L4 17 Z" fill="currentColor"/>
    </svg>
  `,

  /** Suppressed Tactical Sidearm P320 silhouette */
  weaponPistol: `
    <svg viewBox="0 0 72 26" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M16 9 H44 V10 H60 V13.5 H44 V14.5 H31 L27 22 H21 L24 14.5 H16 Z" fill="currentColor"/>
    </svg>
  `,

  /** Heavy AK-74M silhouette with curved banana mag */
  weaponAk: `
    <svg viewBox="0 0 72 26" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M4 13 L15 10 H40 V8.5 H52 V10.5 H68 V12.5 H54 V14 H45 L48 23 H42 L38 14.5 H27 L24 21 H20 L22 14.5 H14 L7 19 H4 Z" fill="currentColor"/>
    </svg>
  `,

  /** AX-50 .50 Cal Bolt-Action Sniper silhouette with tall scope & muzzle brake */
  weaponSniper: `
    <svg viewBox="0 0 72 26" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M2 13 H14 L18 11 H24 V6.5 H42 V10 H28 V11 H64 V9.5 H70 V14.5 H64 V13 H47 L51 20 H48 L44 14 H37 V19 H31 V14 H22 L19 20 H15 L17 14.5 H12 L8 18 H2 Z" fill="currentColor"/>
    </svg>
  `,

  /** MK14-EBR Marksman DMR silhouette with mid-range scope */
  weaponDmr: `
    <svg viewBox="0 0 72 26" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M4 12 H16 L20 10.5 H27 V7.5 H40 V10.5 H66 V12.5 H52 V14.5 H41 V20 H36 V14.5 H26 L23 21 H19 L21 14.5 H14 L8 18 H4 Z" fill="currentColor"/>
    </svg>
  `,

  /** DEAGLE .50 Heavy Hand Cannon silhouette */
  weaponDeagle: `
    <svg viewBox="0 0 72 26" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M18 7 H54 V13.5 H36 L31 23 H23 L26 14 H18 Z" fill="currentColor"/>
    </svg>
  `,

  /** G18-AUTO Machine Pistol with extended mag silhouette */
  weaponG18: `
    <svg viewBox="0 0 72 26" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M20 8 H50 V13.5 H34 L29 24.5 H23 L26.5 14 H20 Z" fill="currentColor"/>
    </svg>
  `,

  /** Gyroscope orbit icon */
  gyroIcon: `
    <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <circle cx="12" cy="12" r="2.2" fill="currentColor"/>
      <ellipse cx="12" cy="12" rx="9" ry="4" stroke="currentColor" stroke-width="1.8"/>
      <ellipse cx="12" cy="12" rx="9" ry="4" transform="rotate(60 12 12)" stroke="currentColor" stroke-width="1.8"/>
      <ellipse cx="12" cy="12" rx="9" ry="4" transform="rotate(-60 12 12)" stroke="currentColor" stroke-width="1.8"/>
    </svg>
  `,

  /** Haptic vibration waves icon */
  vibrateIcon: `
    <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <rect x="8" y="4" width="8" height="16" rx="1.8" stroke="currentColor" stroke-width="1.8"/>
      <path d="M4.5 8.5 V15.5 M2 10 V14 M19.5 8.5 V15.5 M22 10 V14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
    </svg>
  `,

  /** Fullscreen corner brackets icon */
  fullscreenIcon: `
    <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M4 9 V4 H9 M15 4 H20 V9 M20 15 V20 H15 M9 20 H4 V15" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  `,
} as const;

export function getWeaponIconSvg(id: string): string {
  switch (id) {
    case 'ak74': return TACTICAL_ICONS.weaponAk;
    case 'mp7': return TACTICAL_ICONS.weaponSmg;
    case 'm870': return TACTICAL_ICONS.weaponShotgun;
    case 'ax50': return TACTICAL_ICONS.weaponSniper;
    case 'mk14': return TACTICAL_ICONS.weaponDmr;
    case 'deagle': return TACTICAL_ICONS.weaponDeagle;
    case 'g18': return TACTICAL_ICONS.weaponG18;
    case 'p320': return TACTICAL_ICONS.weaponPistol;
    case 'm4a1':
    default:
      return TACTICAL_ICONS.weaponRifle;
  }
}
