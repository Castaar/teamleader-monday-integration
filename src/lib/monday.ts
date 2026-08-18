// Helper-functies om met de Monday.com GraphQL API te praten
// Docs: https://developer.monday.com/api-reference/

const MONDAY_API_URL = "https://api.monday.com/v2";

async function mondayRequest(query: string, variables: Record<string, unknown>) {
  const res = await fetch(MONDAY_API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: process.env.MONDAY_API_TOKEN!,
    },
    body: JSON.stringify({ query, variables }),
  });

  const json = await res.json();

  if (json.errors) {
    throw new Error(`Monday API error: ${JSON.stringify(json.errors)}`);
  }

  return json.data;
}

interface CreateItemParams {
  boardId: string;
  groupId: string; // bv. de "NIEUWE PROJECTEN" groep-ID
  itemName: string; // bv. "KREKELHOF - Website"
  // column_values: object met kolom-ID's als key, bv. { offerte: 4500, status: { label: "Nieuw" } }
  columnValues?: Record<string, unknown>;
}

export async function createMondayItem({
  boardId,
  groupId,
  itemName,
  columnValues,
}: CreateItemParams) {
  const query = `
    mutation CreateItem($boardId: ID!, $groupId: String!, $itemName: String!, $columnValues: JSON) {
      create_item(
        board_id: $boardId,
        group_id: $groupId,
        item_name: $itemName,
        column_values: $columnValues
      ) {
        id
      }
    }
  `;

  const variables = {
    boardId,
    groupId,
    itemName,
    columnValues: columnValues ? JSON.stringify(columnValues) : undefined,
  };

  return mondayRequest(query, variables);
}

// Handig hulpmiddel tijdens setup: haalt alle groepen + kolommen van een board op,
// zodat je de juiste group_id en kolom-ID's kan vinden zonder in de UI te zoeken.
export async function getBoardStructure(boardId: string) {
  const query = `
    query GetBoard($boardId: [ID!]) {
      boards(ids: $boardId) {
        id
        name
        groups {
          id
          title
        }
        columns {
          id
          title
          type
        }
      }
    }
  `;

  return mondayRequest(query, { boardId: [boardId] });
}
