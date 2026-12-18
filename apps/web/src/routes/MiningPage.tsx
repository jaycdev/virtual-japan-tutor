// /mining — the Mining Library: every Mined Sentence, filterable by Source and
// word, with edit, delete, re-translate and mining by hand (issue #151).
import { useSession } from "../session/session.tsx";
import { MiningLibrary } from "../mining/MiningLibrary.tsx";

export function Component() {
  const { client } = useSession();
  return <MiningLibrary client={client} />;
}
