// Everything a person can pick, with its display name, in picker order.
// The renderer looks characters up by id, so this file is the single list of what exists.

export const DEFAULT_NOTBOT_AVATAR = { character: 'notbot-mono-folded', color: 'pink' };

export const NOTBOT_IDEAS = {
  'notbot-mono': { label: 'Mono', pitch: 'The NotBot mark with a white face and a folded dot that moves as NotBot turns.' },
  'notbot-mono-folded': { label: 'Mono folded', pitch: 'Mono folded like the other characters: ten uneven sides, a plump body flat on the ground, and a white ring on a dark page.' },
  'notbot-paperhat': { label: 'Paper Hat', pitch: 'Folded newspaper admiral hat and star pin — pure papercraft chief.' },
  'notbot-maestro': { label: 'Maestro', pitch: 'Tall flared top hat and origami bow tie — the literal orchestrator.' },
  'notbot-bellhop': { label: 'Bellhop', pitch: 'Tilted concierge pillbox cap and crisp collar — always at the desk.' },
  'notbot-crown': { label: 'Crowned', pitch: 'Plump cushion NotBot with a playfully tilted folded paper crown.' },
  'notbot-beret': { label: 'Beret', pitch: 'Draped studio beret and folded neckerchief — thoughtful creative lead.' },
  'notbot-wizard': { label: 'Wizard', pitch: 'Wide-brimmed bent-tip wizard hat — behind-the-scenes magic.' },
  'notbot-acorn': { label: 'Acorn', pitch: 'Tactile seed totem with a chunky cap, bent stem and tiny leaf.' },
  'notbot-cap': { label: 'Cap', pitch: 'Structured folded baseball cap with angled visor and emblem patch.' },
  'notbot-bot': { label: 'Paper Bot', pitch: 'Chamfered box bot with a white face screen, ear dials and swaying antenna.' },
  'notbot-hub': { label: 'Hub', pitch: 'Sculpted totem crowned by three orbiting paper diamonds that sway together.' },
  'notbot-beanie': { label: 'Beanie', pitch: 'Cozy cuffed knit beanie topped with a bouncy swaying pom-pom.' },
  'notbot-aviator': { label: 'Aviator', pitch: 'Earflap co-pilot cap with twin folded goggles pushed up on the brow.' },
  'notbot-studio': { label: 'Studio', pitch: 'Chunky folded over-ear headphones — always listening and tuned in.' },
  'notbot-chef': { label: 'Chef', pitch: 'Tall puffed white chef toque and orange neckerchief — running the kitchen.' },
  'notbot-scholar': { label: 'Scholar', pitch: 'Diamond-angled mortarboard cap with a swaying orange corner tassel.' },
  'notbot-windup': { label: 'Wind-Up', pitch: 'Charming clockwork desk toy with a twin-loop brass key on top.' },
  'notbot-bell': { label: 'Desk Bell', pitch: 'Classic concierge service bell with a proud orange push-button plunger.' },
  'notbot-sprout': { label: 'Sprout', pitch: 'Grounded seedling companion with two crisp paper leaves swaying overhead.' },
  'notbot-beacon': { label: 'Beacon', pitch: 'Lighthouse guardian with a bright white lantern room and orange spire.' },
  'notbot-halo': { label: 'Guardian', pitch: 'Serene trust-check keeper with origami side wings and a hovering halo.' },
  'notbot-sleuth': { label: 'Sleuth', pitch: 'Double-billed deerstalker hat, upturned collar and a brass monocle.' },
  'notbot-jester': { label: 'Jester', pitch: 'Playful twin curved jester horns with swaying orange jingle bells.' },
  'notbot-knight': { label: 'Knight', pitch: 'Folded helm with a raised white visor and a sweeping orange plume.' },
  'notbot-astro': { label: 'Astro', pitch: 'Round space-suit helmet with a wide white visor and side comm pods.' },
  'notbot-toadstool': { label: 'Toadstool', pitch: 'Plump white stalk under a wide colored mushroom cap with paper spots.' },
  'notbot-lantern': { label: 'Lantern', pitch: 'Ribbed folded paper lantern framed by dark rims and an arched handle.' },
  'notbot-compass': { label: 'Compass', pitch: 'Pocket-compass router with a dark bezel, north pointer and top ring.' },
  'notbot-bucket': { label: 'Bucket Hat', pitch: 'Laid-back cocked-back white bucket hat with a bright orange ribbon.' },
  'notbot-builder': { label: 'Builder', pitch: 'Ribbed orange safety hard hat with a center crest and white badge.' },
  'notbot-teapot': { label: 'Teapot', pitch: 'Cozy host with a curved folded spout, dark loop handle and lid knob.' },
  'notbot-operator': { label: 'Operator', pitch: 'Switchboard dispatcher with a single-ear headset, orange boom mic and white collar.' },
  'notbot-atc': { label: 'Controller', pitch: 'Air traffic controller in an open white visor and heavy aviation boom headset.' },
  'notbot-marshal': { label: 'Marshal', pitch: 'Runway ground marshal in safety ear defenders waving swaying orange wands.' },
  'notbot-tower': { label: 'Control Tower', pitch: 'Flared panoramic ATC cab with sticker eyes and a swaying rooftop radar dish.' },
  'notbot-director': { label: 'Mission Control', pitch: 'Flight director in a crisp white collar, dark tie and comms headset.' },
  'notbot-logo-mark': { label: 'Logo Mark', pitch: 'Direct 3D logo: thick black ring, recessed white face and pink orb at 1:30.' },
  'notbot-logo-orbit': { label: 'Signal Ring', pitch: 'Black logo ring and white face with a floating pink dot swaying at 1:30.' },
  'notbot-logo-hood': { label: 'Hoodie', pitch: 'Plush dark circular hood around a white face with a pink side pom-pom.' },
  'notbot-logo-dispatch': { label: 'Logo Dispatch', pitch: 'Logo meets ATC: pink 1:30 comms node with a folded boom mic.' },
  'notbot-logo-warm': { label: 'Warm Mark', pitch: 'Pink-first logo: plump colored face framed by a dark ring and white 1:30 orb.' },
  'notbot-logo-perch': { label: 'Perched', pitch: 'Real hollow black ring with a plump pink NotBot perched on its upper rim.' },
  'notbot-logo-crown': { label: 'Logo Halo', pitch: 'Warm rounded NotBot crowned by a floating mini black-ring and pink-dot halo.' },
};

export const CHARACTERS = {
  // Shapes
  drop: 'Drop',
  ball: 'Ball',
  ghost: 'Ghost',
  heart: 'Heart',
  flower: 'Flower',
  planet: 'Planet',
  crystal: 'Crystal',
  pencil: 'Pencil',
  // Creatures
  fox: 'Fox',
  cat: 'Cat',
  dog: 'Dog',
  owl: 'Owl',
  frog: 'Frog',
  penguin: 'Penguin',
  duck: 'Rubber duck',
  // NotBot ideas
  ...Object.fromEntries(Object.entries(NOTBOT_IDEAS).map(([id, { label }]) => [id, label])),
};

