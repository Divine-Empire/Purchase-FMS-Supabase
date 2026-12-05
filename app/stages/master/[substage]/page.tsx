"use client";

import { useParams } from "next/navigation";
import DropdownsMaster from "@/stage-pages/master/dropdownsMaster";
import { MASTER_SUB_STAGES } from "@/lib/constants";

// This literal "master" segment takes priority over the sibling app/stages/[slug] dynamic
// route, so /stages/master/* never falls through to that generic stage dispatcher.
export default function MasterSubStagePage() {
  const params = useParams();
  const substage = params.substage as string;

  if (!MASTER_SUB_STAGES.some((s) => s.slug === substage)) {
    return <div className="p-6">Master sub-stage not found: {substage}</div>;
  }

  return <DropdownsMaster substage={substage} />;
}
