export type Task = {
  run(params?: any): Promise<void>;
};

export enum TaskTitle {
  DETECT_OUTDATED = 'detectOutdated',
  DETECT_CONFLICT = 'detectConflict',
  SYNC_OUTDATED = 'syncOutdated',
  FORCE_PUBLISH = 'forcePublish',
  UPLOAD_TRACES = 'uploadTraces',
  RESET_COMMUNES_FOR_WEBINAIRE = 'resetCommunesForWebinaire',
}

export enum PriorityEnum {
  HIGH = 1,
  LOW = 2,
}
