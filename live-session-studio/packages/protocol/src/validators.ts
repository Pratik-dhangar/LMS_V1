import { z } from 'zod';

export const RoleSchema = z.enum(['trainer', 'learner']);

export const PeerStateSchema = z.enum(['connected', 'disconnected', 'waiting', 'admitted']);

export const ViewRectSchema = z.object({
  cx: z.number(),
  cy: z.number(),
  w: z.number().min(0),
  h: z.number().min(0),
  vc: z.number().int().min(0).optional(),
});

export const ToolAccessSchema = z.object({
  select: z.boolean(),
  drag: z.boolean(),
  draw: z.boolean(),
  view: z.boolean(),
});

export const StrokeAnchorSchema = z.object({
  objectId: z.string().min(1),
  page: z.number().int().min(1),
});

export const StrokeSchema = z.object({
  id: z.string().min(1),
  pts: z.array(z.number()),
  color: z.string(),
  width: z.number().min(0),
  author: RoleSchema,
  tool: z.enum(['pen', 'highlighter']).optional(),
  anchor: StrokeAnchorSchema.optional(),
});

export const BaseObjectSchema = z.object({
  id: z.string().min(1),
  x: z.number(),
  y: z.number(),
  w: z.number().min(0),
  h: z.number().min(0),
  z: z.number(),
  rev: z.number().int().min(0),
  bucketId: z.string().nullable().optional(),
});

export const ImageObjSchema = BaseObjectSchema.extend({
  kind: z.literal('image'),
  src: z.string(),
  title: z.string().optional(),
  framed: z.boolean().optional(),
});

export const PdfObjSchema = BaseObjectSchema.extend({
  kind: z.literal('pdf'),
  src: z.string(),
  page: z.number().int().min(1),
  currentPage: z.number().int().min(1).optional(),
  numPages: z.number().int().min(1).optional(),
});

export const VideoObjSchema = BaseObjectSchema.extend({
  kind: z.literal('video'),
  src: z.string(),
  playing: z.boolean().optional(),
  currentTime: z.number().min(0).optional(),
});

export const YoutubeObjSchema = BaseObjectSchema.extend({
  kind: z.literal('youtube'),
  youtubeId: z.string(),
  playing: z.boolean().optional(),
  currentTime: z.number().min(0).optional(),
});

export const TextObjSchema = BaseObjectSchema.extend({
  kind: z.literal('text'),
  text: z.string().max(5000),
  fontSize: z.number().min(1).optional(),
  color: z.string().optional(),
  bold: z.boolean().optional(),
  align: z.enum(['left', 'center', 'right']).optional(),
});

export const BucketObjSchema = BaseObjectSchema.extend({
  kind: z.literal('bucket'),
  label: z.string(),
  color: z.string(),
});

export const ShapeObjSchema = BaseObjectSchema.extend({
  kind: z.literal('shape'), shape: z.enum(['rect', 'ellipse', 'triangle']),
  stroke: z.string(), fill: z.string().nullable(), strokeWidth: z.number().min(0), label: z.string().optional(),
});
export const ArrowObjSchema = BaseObjectSchema.extend({
  kind: z.literal('arrow'), dir: z.enum(['tl-br', 'tr-bl', 'br-tl', 'bl-tr']),
  head: z.enum(['end', 'both', 'none']), stroke: z.string(), strokeWidth: z.number().min(0),
});
export const BoardObjectSchema = z.discriminatedUnion('kind', [
  ShapeObjSchema, ArrowObjSchema,
  ImageObjSchema,
  PdfObjSchema,
  VideoObjSchema,
  YoutubeObjSchema,
  TextObjSchema,
  BucketObjSchema,
]);

export const StrokeBeginPayloadSchema = z.object({
  id: z.string().min(1),
  color: z.string(),
  width: z.number().min(0),
  tool: z.enum(['pen', 'highlighter']),
  anchor: StrokeAnchorSchema.optional(),
});

export const StrokePointsPayloadSchema = z.object({
  id: z.string().min(1),
  pts: z.array(z.number()),
});

export const StrokeCommitPayloadSchema = z.object({
  id: z.string().min(1),
  pts: z.array(z.number()),
  color: z.string(),
  width: z.number().min(0),
  tool: z.enum(['pen', 'highlighter']).optional(),
  anchor: StrokeAnchorSchema.optional(),
});

export const StrokeEditPayloadSchema = z.object({
  removeIds: z.array(z.string().min(1)).max(2000),
  restoreIds: z.array(z.string().min(1)).max(2000).optional(),
  fragments: z.array(z.object({
    id: z.string().min(1),
    sourceId: z.string().min(1),
    pts: z.array(z.number().finite()).min(2).refine((pts) => pts.length % 2 === 0),
  })).max(2000).optional(),
  strokes: z.array(StrokeSchema).max(4000).optional(),
});

export const ObjectAddPayloadSchema = z.object({
  obj: BoardObjectSchema,
});

export const ObjectUpdatePayloadSchema = z.object({
  id: z.string().min(1),
  rev: z.number().int().min(0),
  patch: z.record(z.unknown()),
});

export const ObjectDeletePayloadSchema = z.union([
  z.object({ id: z.string().min(1) }).strict(),
  z.object({ ids: z.array(z.string().min(1)).min(1) }).strict(),
]);

export const RestorePayloadSchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(2000),
  objects: z.array(BoardObjectSchema).optional(),
  includeObjects: z.boolean().optional(),
});

export const ClearPayloadSchema = z.object({
  scope: z.enum(['strokes', 'objects', 'all']),
});

export const ViewUpdatePayloadSchema = ViewRectSchema.extend({
  force: z.boolean().optional(), smooth: z.boolean().optional(),
});

export const ToolAccessPayloadSchema = ToolAccessSchema;

export const EphemeralPayloadSchema = z.object({
  topic: z.string().min(1),
  data: z.record(z.unknown()),
});

export const SnapshotPayloadSchema = z.object({
  objects: z.array(BoardObjectSchema),
  strokes: z.array(StrokeSchema),
  view: ViewRectSchema,
  toolAccess: ToolAccessSchema,
  rev: z.number().int().min(0),
  ephemeral: z.record(z.record(z.unknown())),
});

export const AckPayloadSchema = z.object({
  id: z.string().min(1),
  rev: z.number().int().min(0),
});

export const ErrorCodeSchema = z.enum([
  'ERR_STALE_REVISION',
  'ERR_FORBIDDEN',
  'ERR_RATE_LIMITED',
  'ERR_INVALID_MESSAGE',
  'ERR_NOT_ADMITTED',
]);

export const ErrorPayloadSchema = z.object({
  code: ErrorCodeSchema,
  message: z.string(),
  data: z.record(z.unknown()).optional(),
});

export const PeerPayloadSchema = z.object({
  role: RoleSchema,
  state: PeerStateSchema,
  displayName: z.string().min(1).max(100).optional(),
  left: z.boolean().optional(),
});

export const MessageTypeSchema = z.enum([
  'stroke_begin',
  'stroke_points',
  'stroke_commit',
  'stroke_edit',
  'object_add',
  'object_update',
  'object_delete',
  'restore',
  'clear',
  'view_update',
  'tool_access',
  'ephemeral',
  'snapshot',
  'ack',
  'error',
  'peer',
]);

export const EnvelopeBaseSchema = z.object({
  v: z.literal(1),
  type: MessageTypeSchema,
  id: z.string().optional(),
  seq: z.number().int().min(0).optional(),
  ts: z.number().min(0),
  from: RoleSchema.optional(),
  payload: z.record(z.unknown()),
});

export const StrokeBeginMessageSchema = EnvelopeBaseSchema.extend({
  type: z.literal('stroke_begin'),
  payload: StrokeBeginPayloadSchema,
});

export const StrokePointsMessageSchema = EnvelopeBaseSchema.extend({
  type: z.literal('stroke_points'),
  payload: StrokePointsPayloadSchema,
});

export const StrokeCommitMessageSchema = EnvelopeBaseSchema.extend({
  type: z.literal('stroke_commit'),
  payload: StrokeCommitPayloadSchema,
});

export const StrokeEditMessageSchema = EnvelopeBaseSchema.extend({
  type: z.literal('stroke_edit'),
  payload: StrokeEditPayloadSchema,
});

export const ObjectAddMessageSchema = EnvelopeBaseSchema.extend({
  type: z.literal('object_add'),
  payload: ObjectAddPayloadSchema,
});

export const ObjectUpdateMessageSchema = EnvelopeBaseSchema.extend({
  type: z.literal('object_update'),
  payload: ObjectUpdatePayloadSchema,
});

export const ObjectDeleteMessageSchema = EnvelopeBaseSchema.extend({
  type: z.literal('object_delete'),
  payload: ObjectDeletePayloadSchema,
});

export const RestoreMessageSchema = EnvelopeBaseSchema.extend({
  type: z.literal('restore'),
  payload: RestorePayloadSchema,
});

export const ClearMessageSchema = EnvelopeBaseSchema.extend({
  type: z.literal('clear'),
  payload: ClearPayloadSchema,
});

export const ViewUpdateMessageSchema = EnvelopeBaseSchema.extend({
  type: z.literal('view_update'),
  payload: ViewUpdatePayloadSchema,
});

export const ToolAccessMessageSchema = EnvelopeBaseSchema.extend({
  type: z.literal('tool_access'),
  payload: ToolAccessPayloadSchema,
});

export const EphemeralMessageSchema = EnvelopeBaseSchema.extend({
  type: z.literal('ephemeral'),
  payload: EphemeralPayloadSchema,
});

export const SnapshotMessageSchema = EnvelopeBaseSchema.extend({
  type: z.literal('snapshot'),
  payload: SnapshotPayloadSchema,
});

export const AckMessageSchema = EnvelopeBaseSchema.extend({
  type: z.literal('ack'),
  payload: AckPayloadSchema,
});

export const ErrorMessageSchema = EnvelopeBaseSchema.extend({
  type: z.literal('error'),
  payload: ErrorPayloadSchema,
});

export const PeerMessageSchema = EnvelopeBaseSchema.extend({
  type: z.literal('peer'),
  payload: PeerPayloadSchema,
});

export const ProtocolMessageSchema = z.discriminatedUnion('type', [
  StrokeBeginMessageSchema,
  StrokePointsMessageSchema,
  StrokeCommitMessageSchema,
  StrokeEditMessageSchema,
  ObjectAddMessageSchema,
  ObjectUpdateMessageSchema,
  ObjectDeleteMessageSchema,
  RestoreMessageSchema,
  ClearMessageSchema,
  ViewUpdateMessageSchema,
  ToolAccessMessageSchema,
  EphemeralMessageSchema,
  SnapshotMessageSchema,
  AckMessageSchema,
  ErrorMessageSchema,
  PeerMessageSchema,
]);

export function validateEnvelope(data: unknown) {
  return EnvelopeBaseSchema.parse(data);
}

export function validateMessage(data: unknown) {
  return ProtocolMessageSchema.parse(data);
}
