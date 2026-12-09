-- Voice pitches upload as audio/webm (Chrome) or audio/mp4 (Safari); the evidence bucket only
-- accepted video, so voice takes failed with "mime type audio/webm is not supported".
update storage.buckets
set allowed_mime_types = array[
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'audio/webm',
  'audio/mp4',
  'audio/mpeg',
  'audio/ogg',
  'text/plain',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation'
]
where id = 'evidence';
