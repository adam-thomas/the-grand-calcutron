import {observable, reaction} from "mobx";

import mutateTask from "./api_mutation_buffer";


export default class Task {
    @observable text = "";
    @observable sort_order = undefined;
    @observable children = {};
    @observable done = false;

    // Store the count of the task's children according to the backend. This is returned from the
    // load_task/ endpoint in order to correctly display tasks whose children haven't been loaded
    // yet. It's never recalculated by the frontend.
    @observable num_children = 0;

    @observable to_create = false;
    @observable to_delete = false;

    id = null;
    parent = null;

    // The parent_id isn't meant to be used as a representative field, but we do need to cache it
    // when retrieving tasks from the backend, so that we can attach the task to its actual parent
    // later on.
    _parent_id = null;

    // Use a temporary ID while the task doesn't exist in the backend.
    temporary_id = null;

    constructor({ text="", sort_order=undefined, num_children=0, done=false, id=null, parent_id=null, parent=null }) {
        this.text = text;
        this.sort_order = sort_order;
        this.num_children = num_children;
        this.done = done;
        this.id = id;

        if (parent) {
            this.parent = parent;
            this._parent_id = parent.id;
        } else {
            this._parent_id = parent_id;
        }

        if (id === null) {
            this.temporary_id = Date.now();
            this.to_create = true;
        }

        // Save this task to the backend whenever certain data fields are updated.
        reaction(() => {
            return [
                this.text,
                this.sort_order,
                this.done,
                this.to_delete,
            ]
        }, this.save.bind(this));
    }

    save() {
        // Call the correct mutation - create, update, or delete - based on the to_create
        // and to_delete flags.
        if (this.to_create) {
            // If the task needs to be created and deleted, it doesn't exist in the database
            // anyway, so do nothing.
            if (this.to_delete) {
                return;
            }

            // If the task is being created, call a create mutation and set the to_create
            // flag to false immediately. This will prevent any double-creates; the buffering
            // system will make sure future updates are valid even if the create API call
            // hasn't happened yet.
            this.to_create = false;
            mutateTask(this, "create");

        } else if (this.to_delete) {
            mutateTask(this, "delete");
        } else {
            mutateTask(this, "update");
        }
    }
}
