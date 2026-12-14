import { useEffect, useState } from "react";
import { TextAttributes } from "@opentui/core";
import { useDialog } from "../../providers/dialog";
import { DialogSearchList } from "../../providers/dialog/dialog-search-list";
import { useTheme } from "../../providers/theme";
import { clearSkillCache, listSkills, type Skill } from "../../lib/skills";

type Props = {
    /** Puts `@skill:<name> ` in the input bar. */
    onUseSkill: (name: string) => void;
};

/**
 * /skills: every skill found (project first), where it lives, and whether
 * the model may load it itself. Enter inserts `@skill:<name>`.
 */
export function SkillsDialogContent({ onUseSkill }: Props) {
    const dialog = useDialog();
    const { colors } = useTheme();
    const [skills, setSkills] = useState<Skill[] | null>(null);

    useEffect(() => {
        clearSkillCache(); // pick up skills added since the last look
        void listSkills().then(setSkills);
    }, []);

    if (skills === null) {
        return <text attributes={TextAttributes.DIM}>Looking for skills…</text>;
    }

    if (skills.length === 0) {
        return (
            <box flexDirection="column" gap={1}>
                <text>No skills found.</text>
                <text attributes={TextAttributes.DIM}>
                    Add a folder with a SKILL.md to .cleocode/skills/ in this project, or ~/.cleocode/skills/ for every
                    project (.claude/skills and .agents/skills work too):
                </text>
                <text fg={colors.success}>{"---\nname: release-notes\ndescription: Write release notes from git log. Use when asked for a changelog.\n---\nSteps…"}</text>
            </box>
        );
    }

    return (
        <box flexDirection="column" gap={1}>
            <DialogSearchList
                items={skills}
                onSelect={(skill) => {
                    onUseSkill(skill.name);
                    dialog.close();
                }}
                filterFn={(skill, query) => {
                    const q = query.toLowerCase();
                    return skill.name.toLowerCase().includes(q) || skill.description.toLowerCase().includes(q);
                }}
                renderItem={(skill, isSelected) => (
                    <box flexDirection="row" gap={1}>
                        <text selectable={false} fg={isSelected ? "black" : colors.info}>
                            {skill.name}
                        </text>
                        <text selectable={false} fg={isSelected ? "black" : "gray"}>
                            {skill.source === "project" ? "project" : "user"}
                            {skill.modelInvocable ? "" : " · manual only"}
                            {skill.description ? ` · ${skill.description}` : " · no description (the model won't see it)"}
                        </text>
                    </box>
                )}
                getKey={(skill) => `${skill.source}:${skill.name}`}
                placeholder="Search skills"
                emptyText="No matching skills"
            />
            <text attributes={TextAttributes.DIM}>
                Enter inserts @skill:name · the model also loads matching skills on its own
            </text>
        </box>
    );
}
