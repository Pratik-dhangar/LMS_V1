import type { BoardObject, Role } from '@live-session-studio/protocol';
import type { IconName } from '../../../ui/icons';
import type { BoardTool } from '../boardStore';

export type OptionControlId =
  | 'colour'
  | 'highlighterColour'
  | 'laserColour'
  | 'sizeDots'
  | 'widthSlider'
  | 'snapShapes'
  | 'clearStrokes'
  | 'clearAll'
  | 'shapeType'
  | 'fill'
  | 'arrowType'
  | 'arrowHead'
  | 'textSize'
  | 'bold'
  | 'align'
  | 'bringToFront'
  | 'sendToBack'
  | 'deleteObj'
  | 'bucketColour'
  | 'bucketRename';

export type ToolGroup = 'navigation' | 'draw' | 'objects' | 'pointer';

export interface ToolDefinition {
  id: BoardTool;
  icon: IconName;
  label: string;
  shortcut: string;
  roles: readonly Role[];
  group: ToolGroup;
  options: readonly OptionControlId[];
  overflowOptions?: readonly OptionControlId[];
}

export const TOOL_REGISTRY: Record<BoardTool, ToolDefinition> = {
  select: {
    id: 'select',
    icon: 'Select',
    label: 'Select',
    shortcut: 'V',
    roles: ['trainer', 'learner'],
    group: 'navigation',
    options: [],
  },
  hand: {
    id: 'hand',
    icon: 'Hand',
    label: 'Pan',
    shortcut: 'H',
    roles: ['trainer', 'learner'],
    group: 'navigation',
    options: [],
  },
  pen: {
    id: 'pen',
    icon: 'Pen',
    label: 'Pen',
    shortcut: 'P',
    roles: ['trainer', 'learner'],
    group: 'draw',
    options: ['colour', 'sizeDots'],
    overflowOptions: ['widthSlider', 'snapShapes'],
  },
  highlighter: {
    id: 'highlighter',
    icon: 'Highlighter',
    label: 'Highlighter',
    shortcut: 'M',
    roles: ['trainer', 'learner'],
    group: 'draw',
    options: ['highlighterColour', 'sizeDots'],
    overflowOptions: ['widthSlider'],
  },
  eraser: {
    id: 'eraser',
    icon: 'Eraser',
    label: 'Eraser',
    shortcut: 'E',
    roles: ['trainer'],
    group: 'draw',
    options: ['sizeDots'],
    overflowOptions: ['widthSlider', 'clearStrokes', 'clearAll'],
  },
  rectangle: {
    id: 'rectangle',
    icon: 'Rect',
    label: 'Rectangle',
    shortcut: 'R',
    roles: ['trainer'],
    group: 'objects',
    options: ['shapeType', 'colour', 'fill', 'sizeDots'],
  },
  ellipse: {
    id: 'ellipse',
    icon: 'Ellipse',
    label: 'Ellipse',
    shortcut: 'O',
    roles: ['trainer'],
    group: 'objects',
    options: ['shapeType', 'colour', 'fill', 'sizeDots'],
  },
  triangle: {
    id: 'triangle',
    icon: 'Triangle',
    label: 'Triangle',
    shortcut: 'G',
    roles: ['trainer'],
    group: 'objects',
    options: ['shapeType', 'colour', 'fill', 'sizeDots'],
  },
  arrow: {
    id: 'arrow',
    icon: 'Arrow',
    label: 'Arrow',
    shortcut: 'A',
    roles: ['trainer'],
    group: 'objects',
    options: ['arrowType', 'colour', 'sizeDots', 'arrowHead'],
  },
  line: {
    id: 'line',
    icon: 'Line',
    label: 'Line',
    shortcut: 'Shift+A',
    roles: ['trainer'],
    group: 'objects',
    options: ['arrowType', 'colour', 'sizeDots', 'arrowHead'],
  },
  text: {
    id: 'text',
    icon: 'Text',
    label: 'Text',
    shortcut: 'T',
    roles: ['trainer'],
    group: 'objects',
    options: ['colour', 'textSize', 'bold', 'align'],
  },
  laser: {
    id: 'laser',
    icon: 'Laser',
    label: 'Laser',
    shortcut: 'L',
    roles: ['trainer', 'learner'],
    group: 'pointer',
    options: ['laserColour'],
  },
};

export const SHAPE_TOOLS = ['rectangle', 'ellipse', 'triangle'] as const;
export const ARROW_TOOLS = ['arrow', 'line'] as const;

export const SELECTION_OPTIONS_BY_KIND: Record<BoardObject['kind'], readonly OptionControlId[]> = {
  shape: ['colour', 'fill', 'sizeDots'],
  arrow: ['colour', 'sizeDots', 'arrowHead'],
  text: ['colour', 'textSize', 'bold', 'align'],
  image: ['bringToFront', 'sendToBack', 'deleteObj'],
  video: ['bringToFront', 'sendToBack', 'deleteObj'],
  youtube: ['bringToFront', 'sendToBack', 'deleteObj'],
  pdf: ['bringToFront', 'sendToBack', 'deleteObj'],
  bucket: ['bucketColour', 'bucketRename', 'deleteObj'],
};

export interface ResolvedOptions {
  options: OptionControlId[];
  overflow: OptionControlId[];
}

export function resolveOptionsForState(
  tool: BoardTool,
  selectedObjects: readonly BoardObject[],
  role: Role,
): ResolvedOptions {
  if (selectedObjects.length > 0) {
    if (role !== 'trainer') {
      return { options: [], overflow: [] };
    }
    const sets = selectedObjects.map((obj) => SELECTION_OPTIONS_BY_KIND[obj.kind]);
    const first = sets[0] ?? [];
    const common = first.filter((opt) => sets.every((s) => s.includes(opt)));
    return { options: common, overflow: [] };
  }

  const def = TOOL_REGISTRY[tool];
  if (!def || !(def.roles as readonly string[]).includes(role)) {
    return { options: [], overflow: [] };
  }
  const overflow =
    role === 'learner'
      ? (def.overflowOptions ?? []).filter((opt) => opt === 'widthSlider')
      : [...(def.overflowOptions ?? [])];
  return { options: [...def.options], overflow };
}
