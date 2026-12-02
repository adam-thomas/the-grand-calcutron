import { observer } from "mobx-react";
import React from "react";
import { ContextMenuTrigger } from "react-contextmenu";

import navigate from "../navigation/navigate";
import taskState, { INTERACTION_MODES } from "../state_management/state";
import AutoSizeTextarea from "./textarea";
import TaskDropzone from "./dropzone";
import { isBuffered } from "../state_management/api_mutation_buffer";
import { runInAction } from "mobx";


@observer export default class SingleTask extends React.Component {
    constructor(props) {
        super(props);

        this.state = {
            is_new: this.props.task.to_create,
        }
    }

    dragStart() {
        if (!taskState.isInteracting()) {
            taskState.setInteraction(INTERACTION_MODES.DRAG, this.props.task);
        }
    }

    dragEnd() {
        if (taskState.isInteracting(INTERACTION_MODES.DRAG)) {
            taskState.setInteraction();
        }
    }

    activate() {
        navigate.toTask(this.props.task);
    }

    handleDelete() {
        taskState.deleteTask(this.props.task);
    }

    showEditMode() {
        if (taskState.isInteracting()) {
            return;
        }

        taskState.setInteraction(INTERACTION_MODES.EDIT, this.props.task, {
            edit_field_contents: this.props.task.text,
            previous_contents: this.props.task.text,
        });
    }
    
    clearEditState() {
        taskState.setInteraction();
        this.setState({
            is_new: false,
        });
    }

    handleSaveEditButton() {
        // If the task is saved with empty contents, delete it. Otherwise, save the current
        // text and close the editing UI.
        let text = taskState.interaction.data.edit_field_contents;

        if (!text || text === "") {
            this.handleDelete();
        } else {
            runInAction(() => {
                this.props.task.text = text;
            });
        }

        this.clearEditState();
    }

    handleCancelEditButton() {
        // When a task is being written for the first time, and the user closes the edit UI,
        // delete the task. Otherwise, restore it to the contents it had before editing.
        if (this.state.is_new) {
            this.handleDelete();
        } else {
            runInAction(() => {
                this.props.task.text = taskState.interaction.data.previous_contents;
            });
        }

        this.clearEditState();
    }

    handleEditTextInput(event) {
        const text = event.target.value;
        taskState.setInteraction(INTERACTION_MODES.EDIT, this.props.task, {
            ...taskState.interaction.data,
            edit_field_contents: text,
        });
        runInAction(() => {
            this.props.task.text = text;
        });
    }

    handleEscEnter(event) {
        if (event.key === "Enter") {
            // Block the onChange handler from also firing using event.preventDefault.
            event.preventDefault();
            this.handleSaveEditButton();
        } else if (event.key === "Escape") {
            event.preventDefault();
            this.handleCancelEditButton();
        }
    }

    toggleDone(event) {
        event.stopPropagation();
        runInAction(() => {
            this.props.task.done = !this.props.task.done;
        })
    }

    parseTextForURLs(text) {
        // Look through the task's text for any URLs. Return a list of components -
        // either text or <a href> elements.
        const url_index = text.indexOf("http", url_index);

        if (url_index === -1) {
            return [text];
        }

        let result = [text.slice(0, url_index)];

        let space_index = text.indexOf(" ", url_index);
        if (space_index === -1) {
            space_index = text.length;
        }

        const url = text.slice(url_index, space_index);
        result.push(
            <a key={url} onClick={(e) => e.stopPropagation()} href={url} target="_blank">{url}</a>
        );

        // Recur to look for any other URLs.
        const rest_of_text = this.parseTextForURLs(text.slice(space_index));
        return result.concat(rest_of_text);
    }

    renderDoneCheckbox() {
        let checkbox_class = "imitation-checkbox";
        if (this.props.task.done) {
            checkbox_class = "checked " + checkbox_class;
        }

        if (isBuffered(this.props.task)) {
            return (
                <div className="loading checkbox-wrapper">
                    <div className={checkbox_class}>
                        <span className="ellipsis">···</span>
                    </div>
                </div>
            );
        }
        
        return (
            <div className="checkbox-wrapper" onClick={this.toggleDone.bind(this)}>
                <div className={checkbox_class} />
            </div>
        );
    }

    renderTaskText() {
        // Show a caret indicating that this task has children if we have any *or* if the backend
        // supplied a nonzero num_children when the task was last loaded.
        const show_children_caret = (
            Object.keys(this.props.task.children).length > 0 ||
            this.props.task.children_to_load !== null
        );

        return (
            <ContextMenuTrigger
                id="task-context-menu"
                key="task-text"
                disableIfShiftIsPressed={true}
                holdToDisplay={500}
                collect={(props) => {
                    // This function is called when the context menu is opened, in order to
                    // gather useful data about the thing that opened it. We can also use this
                    // to track that this is the open object.
                    taskState.context_menu_source_task = this.props.task;
                    return {
                        showEditCallback: this.showEditMode.bind(this),
                        deleteCallback: this.handleDelete.bind(this),
                    }
                }}
                attributes={{
                    className: "task-entry",
                    onClick: this.activate.bind(this),
                }}
            >
                {this.renderDoneCheckbox()}

                <span className="task-text">{this.parseTextForURLs(this.props.task.text)}</span>

                {show_children_caret &&
                    <div className="caret-wrapper">
                        <div className="caret" />
                    </div>
                }
            </ContextMenuTrigger>
        );
    }

    renderEditForm() {
        return (
            <div key="add-form" className="edit-form task-entry">
                <AutoSizeTextarea
                    autoFocus={true}
                    value={taskState.interaction.data.edit_field_contents || ""}
                    onChange={this.handleEditTextInput.bind(this)}
                    onKeyDown={this.handleEscEnter.bind(this)}
                />

                <div className="actions">
                    <button className="cancel submit" onClick={this.handleCancelEditButton.bind(this)}>&#8634;</button>
                    <button className="save submit" onClick={this.handleSaveEditButton.bind(this)}>&#10003;</button>
                </div>
            </div>
        );
    }

    render() {
        const is_editing = taskState.isInteracting(INTERACTION_MODES.EDIT, this.props.task);
        const draggable = !is_editing && !taskState.is_mobile;
        const is_context_menu_source = (taskState.context_menu_source_task === this.props.task);

        const className = [
            is_context_menu_source ? "hover-lock" : "",
            this.props.is_active ? "active" : "",
            "main-row",
        ].join(" ");

        return (
            <div
                key="main-row"
                className={className}
                draggable={draggable}
                onDragStart={draggable ? this.dragStart.bind(this) : null}
                onDragEnd={draggable ? this.dragEnd.bind(this) : null}
            >
                {is_editing
                    ? this.renderEditForm()
                    : this.renderTaskText()
                }

                <TaskDropzone zoneType="in" task={this.props.task} />
            </div>
        );
    }
}

