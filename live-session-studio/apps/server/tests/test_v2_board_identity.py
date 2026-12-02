import asyncio
from uuid import uuid4

from app.v2.persistence import (
    PendingChanges,
    create_room_in_db,
    flush_room_changes,
    load_room_from_db,
)


def test_board_ids_are_room_scoped_across_flushes() -> None:
    async def run() -> None:
        first_id, second_id = str(uuid4()), str(uuid4())
        object_id, stroke_id = str(uuid4()), str(uuid4())
        for room_id, position in ((first_id, 10.0), (second_id, 20.0)):
            await create_room_in_db(room_id, "SAMPLE01")
            await flush_room_changes(
                room_id,
                PendingChanges(
                    upserted_objects={
                        object_id: {"kind": "text", "x": position, "y": 0, "w": 30, "h": 30, "z": 0, "rev": 1},
                    },
                    added_strokes={
                        stroke_id: {"pts": [position, 0, position, 1], "color": "#000", "width": 2, "author": "trainer"},
                    },
                ),
            )

        await flush_room_changes(
            first_id,
            PendingChanges(deleted_object_ids={object_id}, soft_deleted_stroke_ids={stroke_id}),
        )
        first = await load_room_from_db(first_id)
        second = await load_room_from_db(second_id)
        assert first is not None and second is not None
        assert object_id not in first.objects and stroke_id not in first.strokes
        assert first.deleted_objects[object_id]["x"] == 10
        assert first.deleted_strokes[stroke_id]["pts"] == [10, 0, 10, 1]
        assert second.objects[object_id]["x"] == 20
        assert second.strokes[stroke_id]["pts"] == [20, 0, 20, 1]

        await flush_room_changes(first_id, PendingChanges(restored_object_ids={object_id}, restored_stroke_ids={stroke_id}))
        first = await load_room_from_db(first_id)
        assert first is not None
        assert first.objects[object_id]["x"] == 10
        assert first.strokes[stroke_id]["pts"] == [10, 0, 10, 1]

    asyncio.run(run())
