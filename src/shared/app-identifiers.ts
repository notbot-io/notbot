export const botIdOf = (path: string) =>
  /^\/bot\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(path)?.[1];

export function preparedWorkId(path: string) {
  return (
    /^\/prepared\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i.exec(
      path,
    )?.[1] ?? null
  );
}
