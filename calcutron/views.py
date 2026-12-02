from django.contrib.auth.mixins import LoginRequiredMixin
from django.db.models import Q
from django.db.models.aggregates import Count
from django.db.models.expressions import RawSQL
from django.http import JsonResponse
from django.views.generic import TemplateView, View
from rest_framework.generics import CreateAPIView, ListAPIView, RetrieveDestroyAPIView, UpdateAPIView
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.serializers import ValidationError

from .models import Task
from .permissions import can_access_task, TaskAccessPermission
from .serializers import TaskBulkEditSerializer, TaskSerializer, TASK_API_FIELDS



class MainView(LoginRequiredMixin, TemplateView):
    template_name = "calcutron/main.html"


class LoginHealthCheck(LoginRequiredMixin, View):
    """
    A basic healthcheck endpoint. The frontend can poll this, and will receive a redirect to the
    login page if the user's session has lapsed.

    TODO: Turn this into a REST view and do the redirecting in the frontend.
    """
    def get(self, request, *args, **kwargs):
        return JsonResponse({"success": True})


class UserTasksMixin:
    model_class = Task
    serializer_class = TaskSerializer
    permission_classes = [IsAuthenticated, TaskAccessPermission]
    
    def get_queryset(self):
        return Task.objects.for_user(self.request.user)

    def check_parent(self, task_data):
        """
        Check that if a task is being created or moved under a parent, that that parent
        is also accessible to this user.
        """
        parent_id = task_data.get("parent_id", None)
        if parent_id and not can_access_task(self.request.user, Task.objects.get(id=parent_id)):
            raise ValidationError("Cannot assign to this parent.")
        
    def calculate_top_level_parent(self, task):
        """
        Figure out what a task's top-level parent should be based on its current parent
        (or lack thereof).
        """
        if task.parent is None:
            return None
        
        if task.parent.parent is None:
            return task.parent
        
        return task.parent.top_level_parent
    
    def set_task_data(self, saved_task):
        """
        Set a Task instance's user list and top_level_parent according
        to its position in the hierarchy.
        """
        saved_task.top_level_parent = self.calculate_top_level_parent(saved_task)
        saved_task.save()
        
        if saved_task.parent is None:
            saved_task.users.add(self.request.user)
        else:
            saved_task.users.set([])


class LoadTaskView(UserTasksMixin, ListAPIView):
    """
    Load a task, its immediate children, and *their* immediate children. If the
    `include_parents` GET arg is included, load the tasks above the named one in the
    hierarchy as well. The `pk` kwarg can be a task ID, or `None` to load (children of)
    the root task.

    For each task, include an annotation that denotes whether it has children, so we can
    show the arrow in the UI. The idea is to make navigation seamless by always loading
    one step ahead of the user. Some navigation operations will necessitate a loading
    hitch, but most should be smooth.

    TODO: All of the above.
    """
    def list(self, request, *args, **kwargs):
        include_ancestors = bool(request.GET.get("include_ancestors", False))
        task_id = self.kwargs.get("pk", None)

        # Retrieve all tasks this user is allowed access to.
        all_tasks = self.filter_queryset(self.get_queryset())

        # For a None task_id, the queryset we need is anything at the root or a child
        # of one of those.
        if task_id is None:
            queryset = all_tasks.filter(
                Q(parent__isnull=True) | Q(parent__parent__isnull=True)
            )

        elif not include_ancestors:
            queryset = all_tasks.filter(
                Q(id=task_id) | Q(parent__id=task_id) | Q(parent__parent__id=task_id)
            )

        else:
            # Get the selected task's immediate children.
            immediate_children = all_tasks.filter(parent_id=task_id)

            # Get the task itself and all its parents, using raw SQL to avoid running
            # multiple database queries recursively.
            # Thanks to https://stackoverflow.com/a/39933958 and
            # https://stackoverflow.com/a/48300305
            ancestors = all_tasks.filter(id__in=RawSQL("""
                WITH RECURSIVE ancestors(id, parent_id) AS (
                    SELECT id, parent_id 
                    FROM calcutron_task
                    WHERE id = %s
                UNION ALL
                    SELECT ct.id, ct.parent_id
                    FROM calcutron_task AS ct, ancestors AS t
                    WHERE ct.id = t.parent_id
                )
                SELECT id FROM ancestors
            """, params=[task_id]))

            # Assemble into the queryset:
            #  * All immediate children and ancestors.
            #  * All children of an immediate child or an ancestor.
            #  * All children of the root (parent is None).
            all_descendants = all_tasks.filter(
                Q(parent__in=immediate_children) |
                Q(parent__in=ancestors) |
                Q(parent__isnull=True)
            )
            queryset = (immediate_children | ancestors | all_descendants).distinct()

        # Add on an annotation field with the number of children on a task.
        # This is used on the frontend to display the "has children" UI arrow
        # when the children haven't actually been loaded yet.
        queryset = queryset.annotate(num_children=Count("children"))

        # Bypass the normal DRF serializer, because they're very slow on large lists.
        data = queryset.values("num_children", *TASK_API_FIELDS)

        return Response(data)


class CreateTaskView(UserTasksMixin, CreateAPIView):
    def perform_create(self, serializer):
        self.check_parent(serializer.validated_data)
        saved_task = serializer.save()
        self.set_task_data(saved_task)


class GetDeleteTaskView(UserTasksMixin, RetrieveDestroyAPIView):
    pass


class BulkEditTaskView(UserTasksMixin, UpdateAPIView):
    serializer_class = TaskBulkEditSerializer

    def perform_update(self, serializer):
        for item in serializer.validated_data:
            self.check_parent(item)
        
        saved_tasks = serializer.save()
        
        for task in saved_tasks:
            self.set_task_data(task)

    def update(self, request, *args, **kwargs):
        """Add many=True to the standard functionality so this view can handle bulk requests."""
        partial = kwargs.pop("partial", False)
        instances = self.get_queryset()
        serializer = self.get_serializer(instances, data=request.data, partial=partial, many=True)
        serializer.is_valid(raise_exception=True)
        self.perform_update(serializer)
        return Response(serializer.data)
