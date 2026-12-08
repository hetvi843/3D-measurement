// ASC 3D Takeoff — the JSON contracts the AI must answer in.
//
// One definition per task, shared by EVERY provider: OpenAI gets them as `json_schema`, Gemini
// as `responseSchema`, Claude as a schema stated in the system prompt, and MockProvider builds
// objects that satisfy the same shape. That is what makes providers interchangeable — they all
// answer the same contract, so nothing downstream has to know who answered.

export const LEGEND_SCHEMA = {
  type: 'object',
  properties: {
    entries: {
      type: 'array',
      description: 'One entry per abbreviation defined in the drawing’s legend.',
      items: {
        type: 'object',
        properties: {
          abbreviation: { type: 'string', description: 'The short code exactly as printed, e.g. "SL".' },
          meaning: { type: 'string', description: 'What it stands for, e.g. "Strata Lot".' },
          confidence: { type: 'number', description: '0..1 — how certain you are of this pairing.' },
          location: {
            type: 'object',
            description: 'Where the row sits, as fractions of the image (0..1, from the top-left).',
            properties: {
              x: { type: 'number' },
              y: { type: 'number' },
              width: { type: 'number' },
              height: { type: 'number' },
            },
          },
          reasoning: { type: 'string', description: 'The evidence on the page that supports this.' },
        },
        required: ['abbreviation', 'meaning', 'confidence'],
      },
    },
    notes: { type: 'string' },
  },
  required: ['entries'],
};

export const SPACES_SCHEMA = {
  type: 'object',
  properties: {
    spaces: {
      type: 'array',
      description: 'Every enclosed space in the drawing, labelled or not.',
      items: {
        type: 'object',
        properties: {
          label: {
            type: 'string',
            description:
              'The text printed inside the space, verbatim (e.g. "SL 104", "B", "LOBBY"). ' +
              'Empty string if the space carries no label.',
          },
          points: {
            type: 'array',
            description:
              'The boundary or run, in order. Coordinates are fractions of the analysed region ' +
              '(0..1 from its top-left). A closed boundary needs at least 3 points and closes ' +
              'automatically; an open run needs at least 2 and must not repeat its first point.',
            items: {
              type: 'object',
              properties: { x: { type: 'number' }, y: { type: 'number' } },
              required: ['x', 'y'],
            },
          },
          confidence: { type: 'number', description: '0..1 — how certain you are of this boundary.' },
          reasoning: { type: 'string', description: 'Which walls/lines you traced, and why.' },
          // TASK 5 — several detections that are parts of one real object (the bays of a car
          // park, the planes of a roof) carry the same group name, so they review together.
          group: {
            type: 'string',
            description:
              'The logical object this belongs to, when several detections are parts of one ' +
              'thing (e.g. "Car park", "Roof", "Walkway"). Omit for a standalone space.',
          },
          // TASK 2, Volume mode — a height the DRAWING states. Never an estimate.
          height: {
            type: 'number',
            description:
              'Ceiling or floor-to-floor height in metres, ONLY if the drawing states one for ' +
              'this space. Omit it rather than estimating.',
          },
        },
        required: ['label', 'points', 'confidence'],
      },
    },
    notes: { type: 'string' },
  },
  required: ['spaces'],
};

export default { LEGEND_SCHEMA, SPACES_SCHEMA };
