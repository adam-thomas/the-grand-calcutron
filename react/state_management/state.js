import {action, observable, computed} from "mobx";

import Task from "./task";
import navigate from "../navigation/navigate";
import api_requests from "./api_requests";
import { isBuffered } from "./api_mutation_buffer";


export const INTERACTION_MODES = {
    NONE: null,
    DRAG: "drag",
    EDIT: "edit",

    // TODO: Handling react-contextmenu through this variable is impossible,
    // so currently, this interaction mode doesn't do anything. It might be
    // worth building a context menu by hand in order to improve the UI
    // behaviour overall.
    CONTEXT_MENU: "context_menu",
}


class TaskState {
    // The root task fakes an item at the head of the tree, which makes it easier to write code
    // without having to write special cases for null parents. All tasks with a parent ID of null
    // in the database will point at this root task.
    // (This is needed instead of forcing a root node in the backend because top-level tasks can
    // be shared between users, so there isn't actually a single consistent root to the tree.)
    @observable root_task = new Task({});

    csrf = null;
    @observable active_task = this.root_task;
    @observable screen_width = 0;
    @observable context_menu_source_task = null;

    // State for mutually-exclusive, complex UI interactions.
    @observable interaction = {
        mode: null,  // must be a value from INTERACTION_MODES (we have typescript at home)
        task: null,  // can be null or a Task object being operated on
        data: {},    // arbitrary extra data specific to the interaction
    };

    // A dictionary of tasks indexed by their database IDs, without the fake root.
    // This can be used for direct lookup.
    @observable tasks_by_id = {};

    // A "cached" task ID, which can be set pre-initialisation. When initialise() is called,
    // if this task ID matches a retrieved task, set that to be the active task; otherwise,
    // do nothing. After the first initialise(), this is reset to null, and has no effect.
    start_at_task_id = null;
    

    @action.bound
    loadTasks(selected_task_id=null, include_ancestors=false) {
        /**
         * Poll the task data endpoint and load the results.
         * Designed for use on page load, focus change, navigation, or auto-reload
         * interval.
         */
        let url = (
            selected_task_id
            ? `/load_task/${selected_task_id}/`
            : "/load_task/"
        );

        if (include_ancestors) {
            url += "?include_ancestors=1";
        }

        return api_requests.get(url).then(this.applyLoadedTasks);
    }


    @action.bound
    applyLoadedTasks(tasks) {
        /**
         * Accept a list of tasks from the API and add them to the current state.
         * Tasks will be overwritten unless they have a buffered change, in which case
         * they aren't modified.
         * 
         * TODO: Is there a good way to remove tasks that have been deleted in the
         * database? Seems niche.
         */
        const new_tasks_by_id = {};
        for (let task_data of Object.values(tasks)) {
            let task = this.tasks_by_id[task_data.id];
            
            // Create a new task for the object if one of these apply:
            //  * It's new - we don't recognise its ID.
            //  * It's not being edited or interacted with.
            if (!task || (!isBuffered(task) && task !== this.interaction.task)) {
                task = new Task(task_data);
            }

            new_tasks_by_id[task.id] = task;
            this.tasks_by_id[task.id] = task;
        }

        // Ensure parent-child relationships are consistent across the full set of tasks.
        // At this point, the `parent` that comes in from the database is just an ID; replace
        // it with a proper pointer. Update each task's list of children as well.
        for (let task of Object.values(this.tasks_by_id)) {
            // Skip tasks that haven't been updated or had their parent updated.
            if (new_tasks_by_id[task.id] === undefined && new_tasks_by_id[task._parent_id] === undefined) {
                continue;
            }
            
            let parent_obj = (task._parent_id === null) ? this.root_task : this.tasks_by_id[task._parent_id];

            // For safety - e.g. for dealing with old data - don't explode when encountering
            // tasks with missing parents. Any task with an invalid parent just gets attached
            // to the root.
            if (!parent_obj) {
                parent_obj = this.root_task;
            }

            // Connect the task to its parent.
            task.parent = parent_obj;
            parent_obj.children[task.id] = task;
            parent_obj.children_to_load = null;

            // If this task happens to be the selected one, update our active_task pointer
            // to match the new object.
            if (this.active_task && task.id === this.active_task.id) {
                this.active_task = task;
            }
        }

        // If a starting task ID was precached, and we have that task available, switch to it now.
        // Either way, unset the precached ID so it doesn't get in the way later.
        if (this.start_at_task_id !== null) {
            const starting_task = this.tasks_by_id[this.start_at_task_id];
            if (starting_task) {
                this.active_task = starting_task;
            }

            this.start_at_task_id = null;
        }
    }


    @computed get hierarchy() {
        // Return a list of tasks, starting from the root and ending with the current active task.
        let result = [this.active_task];

        while (result[0].id !== null) {
            result.unshift(result[0].parent);
        }

        return result;
    }


    @computed get columns() {
        // Return as much of the hierarchy as will fit on the screen, prioritising the lower nodes.
        let width = this.screen_width;
        let num_columns = 1;

        if (width >= 1400) {
            num_columns = 4;
        } else if (width >= 1100) {
            num_columns = 3;
        } else if (width >= 800) {
            num_columns = 2;
        }

        return this.hierarchy.slice(-num_columns);
    }


    @computed get is_mobile() {
        // Return true if we think this is a mobile OS.
        // For now, that's just predicated on screen width.
        return (this.screen_width <= 600);
    }


    @action.bound
    setInteraction(mode=null, task=null, data={}) {
        /*
         * Convenience method to handle the interaction format.
         *
         * Includes some basic type validation on the `mode` value.
         * Can be called with no parameters to reset the interaction
         * back to its idle state.
         * If a non-null mode is passed and an interaction is already
         * occurring, does nothing, unless both the mode and task match
         * the current state, in which case the data will be updated.
         */
        if (!Object.values(INTERACTION_MODES).includes(mode)) {
            throw "Invalid interaction mode " + mode;
        }

        if (
            mode &&
            this.interaction.mode &&
            (mode !== this.interaction.mode || task !== this.interaction.task)
        ) {
            return;
        }

        this.interaction = {
            mode: mode,
            task: task,
            data: data,
        };
    }


    isInteracting(mode=undefined, task=undefined) {
        /*
         * If no mode is supplied, return true if any interaction is happening
         * (this.interaction.mode !== null). If a mode is supplied, return
         * true if that type of interaction is happening; if a task is also supplied,
         * return true if that type of interaction is happening to that task.
         */
        if (mode === undefined) {
            return this.interaction.mode !== null;
        }

        if (this.interaction.mode !== mode) {
            return false;
        }

        if (task === undefined) {
            return true;
        }

        return this.interaction.task === task;
    }


    // Look up the given task ID, and activate it if it's available.
    @action.bound
    switchToTaskId(task_id) {
        // If no tasks are currently loaded, precache the given task_id
        // and switch to it after applyLoadedTasks().
        if (Object.keys(this.tasks_by_id).length === 0) {
            this.start_at_task_id = task_id;

            // Fire an API request to load data for the selected task, including
            // its full hierarchy.
            this.loadTasks(task_id, true);
        }

        // Ensure a valid task ID is represented as an integer, since it can come
        // from the page URL as a string. Undefined or null ids point to the root.
        if (task_id !== undefined && task_id !== null) {
            task_id = parseInt(task_id);
        }

        // Fall back to the root for nonexistent IDs. This also correctly accounts
        // for ids of null or undefined.
        const selected_task = this.tasks_by_id[task_id] || this.root_task;

        // Safety check: If this task is *already* selected, do nothing.
        // This avoids spurious interaction clearing.
        if (this.active_task && selected_task === this.active_task) {
            return;
        }

        // Otherwise, activate the new task.
        // Clean up any editing state, so we don't end up with hidden
        // open editors or drag operations blocking up the visible
        // functionality.
        this.setInteraction(null);
        this.active_task = selected_task;

        // Fire an API request to load data for the selected task.
        this.loadTasks(task_id);
    }


    @action.bound
    addTask(parent, task_data) {
        const new_task = new Task({parent, ...task_data});

        const id = new_task.id || new_task.temporary_id;
        parent.children[id] = new_task;
        this.tasks_by_id[id] = new_task;

        return new_task;
    }


    @action.bound
    setRealId(task, id, sort_order) {
        /**
         * After creating a task with a fake ID, use this method to set the actual
         * id used in the database and clear out the old data.
         * 
         * Leave the temporary_id in place; it's used as a key for the React component
         * that holds the task entry. Removing it can disrupt the user's editing flow.
         * Update the task's sort_order value as well, since that's generated by
         * django-orderable in the backend.
         */ 
        delete task.parent.children[task.temporary_id];
        delete this.tasks_by_id[task.temporary_id];

        task.parent.children[id] = task;
        this.tasks_by_id[id] = task;
        task.id = id;
        task.sort_order = sort_order;
    }


    @action.bound
    deleteTask(task) {
        // Move to a layer up, if we're currently at or below this task in the tree.
        if (this.hierarchy.includes(task)) {
            navigate.toTask(task.parent);
        }

        // Set the task's `to_delete` flag, so the mutation buffer knows to remove it
        // from the backend as well.
        task.to_delete = true;

        // Remove the deleted task from objects that reference it.
        delete task.parent.children[task.id || task.temporary_id];
        delete this.tasks_by_id[task.id || task.temporary_id];
    }


    isAncestor(task, potential_ancestor) {
        // Return true iff `potential_ancestor` is above `task` in the tree, or is `task` itself.
        let parent = task;
        do {
            if (parent.id === potential_ancestor.id) {
                return true;
            }

            parent = parent.parent;
        } while (parent !== null);

        return false;
    }


    // Move a task into another parent, and set its sort_order to be at the end of that parent's
    // list of children.
    @action.bound
    setTaskParent(task, target_parent) {
        // If `task` is an ancestor of `target_parent`, do nothing - we don't want to move a task
        // inside itself.
        if (this.isAncestor(target_parent, task)) {
            return;
        }

        // Set the moved task's sort_order to be after those of its new siblings.
        let max_sort_order = 0;
        for (let child of Object.values(target_parent.children)) {
            max_sort_order = Math.max(max_sort_order, child.sort_order);
        }
        task.sort_order = max_sort_order + 1;

        // Move `task` from its parent's set of children to `target_parent`'s set of children.
        let original_parent = task.parent;
        delete original_parent.children[task.id];
        target_parent.children[task.id] = task;
        task.parent = target_parent;
    }


    @action.bound
    moveTaskBefore(task, target_task) {
        // If `task` is an ancestor of `target_task`, do nothing - we don't want to move a task
        // inside itself.
        if (this.isAncestor(target_task, task)) {
            return;
        }

        let target_parent = target_task.parent;

        // If the task being moved isn't in the same level of the hierarchy as the target,
        // update that first.
        if (task.parent !== target_task.parent) {
            this.setTaskParent(task, target_parent);
        }

        let new_sort_order = target_task.sort_order;

        if (task.sort_order > target_task.sort_order) {
            // If the task being moved is currently below the target task,
            // move the target and everything in between the two down by one.
            for (let child of Object.values(target_parent.children)) {
                if (child.sort_order < task.sort_order && child.sort_order >= target_task.sort_order) {
                    child.sort_order = child.sort_order + 1;
                }
            }

        } else {
            // If the task being moved is currently above the target task,
            // move everything between the two (but *not* the target) up by one.
            // Also decrement new_sort_order, so that the moved task comes in above target_task.
            for (let child of Object.values(target_parent.children)) {
                if (child.sort_order > task.sort_order && child.sort_order < target_task.sort_order) {
                    child.sort_order = child.sort_order - 1;
                }
            }
            new_sort_order--;
        }

        task.sort_order = new_sort_order;
    }


    @action.bound
    moveTaskAfter(task, target_task) {
        // If `task` is an ancestor of `target_task`, do nothing - we don't want to move a task
        // inside itself.
        if (this.isAncestor(target_task, task)) {
            return;
        }

        let target_parent = target_task.parent;

        // If the task being moved isn't in the same level of the hierarchy as the target,
        // update that first.
        if (task.parent !== target_task.parent) {
            this.setTaskParent(task, target_parent, true);
        }

        let new_sort_order = target_task.sort_order;

        if (task.sort_order > target_task.sort_order) {
            // If the task being moved is currently below the target task,
            // move everything in between the two (but not the target) down by one.
            // Also increment new_sort_order, so that the moved task comes in below target_task.
            for (let child of Object.values(target_parent.children)) {
                if (child.sort_order < task.sort_order && child.sort_order > target_task.sort_order) {
                    child.sort_order = child.sort_order + 1;
                }
            }
            new_sort_order++;

        } else {
            // If the task being moved is currently above the target task,
            // move the target and everything between the two up by one.
            for (let child of Object.values(target_parent.children)) {
                if (child.sort_order > task.sort_order && child.sort_order <= target_task.sort_order) {
                    child.sort_order = child.sort_order - 1;
                }
            }
        }

        task.sort_order = new_sort_order;
    }
}


let state = new TaskState();
export default state;
