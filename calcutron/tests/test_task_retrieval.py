from .task_test_case import TaskTestCase
from ..models import Task
from ..serializers import TaskSerializer


class TestTaskSerialisation(TaskTestCase):
    def test_serializer_matching(self):
        """
        Check that the list view's output matches how the Task serializer
        renders data, plus a "num_children" annotation field.
        """
        parent = self.create_task("parent", users=[self.user_1])
        self.create_task("child", parent=parent)

        self.client.force_login(self.user_1)
        response = self.client.get("/load_task/")
        self.assertEqual(response.status_code, 200, response.data)
        list_view_data = response.data

        serializer_data = TaskSerializer(list(Task.objects.all()), many=True).data

        expected_num_children = {
            "parent": 1,
            "child": 0,
        }

        for i, entry in enumerate(list_view_data):
            num_children = expected_num_children[entry["text"]]
            self.assertCountEqual(
                entry,
                {**serializer_data[i], "num_children": num_children},
            )

    def test_task_id_validation(self):
        """
        Ensure a request with a non-integer task ID fails, for safety.
        """
        self.create_task("parent", users=[self.user_1])
        self.client.force_login(self.user_1)
        response = self.client.get("/load_task/dodgy_sql/?include_ancestors=1")
        self.assertEqual(response.status_code, 404)


class TestTaskLoading(TaskTestCase):
    @classmethod
    def setUpTestData(cls):
        """
        Create a large and complex hierarchy of tasks.
        """
        super().setUpTestData()

        root_one = cls.create_task("root one", users=[cls.user_1])
        root_one_child = cls.create_task("root one's child", parent=root_one)

        root_two = cls.create_task("root two", users=[cls.user_1])
        cls.create_task("root two's child", parent=root_two)

        target_parent = cls.create_task("target's parent", parent=root_one_child)
        
        cls.target_task = cls.create_task("target task", parent=target_parent)
        target_child = cls.create_task("target's child", parent=cls.target_task)
        target_grandchild = cls.create_task("target's grandchild", parent=target_child)
        cls.create_task("target's great-grandchild", parent=target_grandchild)
        
        sibling_task = cls.create_task("sibling task", parent=target_parent)
        cls.create_task("sibling's child", parent=sibling_task)

    def load_and_check(self, url, expected_texts):
        """
        Access the given task-load URL and assert that the returned tasks have the
        same set of texts as the `expected_texts` list.
        """
        self.client.force_login(self.user_1)
        response = self.client.get(url)
        self.assertEqual(response.status_code, 200, response.data)
        task_texts = [t["text"] for t in response.data]
        self.assertCountEqual(task_texts, expected_texts)

    def test_load_from_root(self):
        """
        Load from the root. We should get all root-level tasks and
        all of their descendants, but nothing else.
        """
        self.load_and_check(
            "/load_task/",
            [
                "root one",
                "root two",
                "root one's child",
                "root two's child",
            ]
        )

    def test_load_specific_task_without_ancestors(self):
        """
        Load a task, its children, and its grandchildren.
        """
        self.load_and_check(
            f"/load_task/{self.target_task.id}/",
            [
                "target task",
                "target's child",
                "target's grandchild",
            ]
        )
        

    def test_load_specific_task_with_ancestors(self):
        """
        Load a specific task. We should see its children and next descendants,
        the task itself, all of its ancestors, all of those ancestors'
        children, and all children of the root. Enough to display the
        hierarchy on-screen but that's it.
        """
        self.load_and_check(
            f"/load_task/{self.target_task.id}/?include_ancestors=1",
            [
                "root one",
                "root two",
                "root one's child",
                "target's parent",
                "target task",
                "target's child",
                "target's grandchild",
                "sibling task",
            ]
        )
