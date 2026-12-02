import {observer} from "mobx-react";
import React from "react";

import navigate from "../navigation/navigate";
import taskState, { INTERACTION_MODES } from "../state_management/state";
import TaskList from "./task_list";


@observer export default class PageColumn extends React.Component {
    constructor(props) {
        super(props);

        this.state = {
            field_contents: "",
        }
    }

    addChild(event) {
        event.preventDefault();

        const new_task = taskState.addTask(this.props.task, {text: ""});
        taskState.setInteraction(
            INTERACTION_MODES.EDIT,
            new_task,
        )
    }

    handleEnter(event) {
        if(event.key === 'Enter'){
            this.addChild(event);
        }
    }

    close() {
        navigate.toTask(this.props.task.parent);
    }

    render() {
        const task = this.props.task;

        return (
            <div className="task-column">
                <div className="heading-wrapper">
                    {this.props.task.parent &&
                        <button key="close" className="close-button" onClick={this.close.bind(this)}>
                            &#10094;
                        </button>
                    }

                    <div key="heading" className="heading">
                        {this.props.task.text || "All Tasks"}
                    </div>

                    {/* When the system needs to load missing children for a selected task, show a spinner. */}
                    {(
                        task === taskState.active_task &&
                        taskState.ongoing_request_count > 0 &&
                        task.num_children !== Object.keys(task.children).length
                    ) && (
                        <div key="spinner" className="loading-spinner"></div>
                    )}
                </div>

                <div key="children" ref={this.children_container_ref} className="child-task-list-wrapper">
                    <TaskList key="subtasks" task={task} />
                </div>


                {this.props.task == taskState.active_task && !taskState.isInteracting() &&
                    <div key="add-new" className="add-new-task-wrapper">
                        <button className="submit" onClick={this.addChild.bind(this)}>+ Add</button>
                    </div>                    
                }
            </div>
        );
    }
}
