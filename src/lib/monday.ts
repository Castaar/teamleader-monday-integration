// Helper-functies om met de Monday.com GraphQL API te praten
// Docs: https://developer.monday.com/api-reference/

const MONDAY_API_URL = "https://api.monday.com/v2";

async function mondayRequest(query: string, variables: Record<string, unknown>, apiToken?: string) {
  const res = await fetch(MONDAY_API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: apiToken || process.env.MONDAY_API_TOKEN!,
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

export async function createMondayItem(
  { boardId, groupId, itemName, columnValues }: CreateItemParams,
  apiToken?: string
) {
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

  return mondayRequest(query, variables, apiToken);
}

// Maakt een subitem aan onder een bestaand item (bv. een plugin onder de website).
export async function createMondaySubitem(
  parentItemId: string,
  itemName: string,
  columnValues?: Record<string, unknown>,
  apiToken?: string
) {
  const query = `
    mutation CreateSubitem($parentItemId: ID!, $itemName: String!, $columnValues: JSON) {
      create_subitem(
        parent_item_id: $parentItemId,
        item_name: $itemName,
        column_values: $columnValues
      ) {
        id
        board { id }
      }
    }
  `;

  return mondayRequest(
    query,
    { parentItemId, itemName, columnValues: columnValues ? JSON.stringify(columnValues) : undefined },
    apiToken
  );
}

// Post een update (comment) op een bestaand item — enkel de auteur/admin kan dit nadien bewerken.
// Geef apiToken mee (persoonlijk token van de offertemaker) zodat de update namens die persoon staat.
export async function createMondayUpdate(itemId: string, body: string, apiToken?: string) {
  const query = `
    mutation CreateUpdate($itemId: ID!, $body: String!) {
      create_update(item_id: $itemId, body: $body) {
        id
      }
    }
  `;

  return mondayRequest(query, { itemId, body }, apiToken);
}

// Maakt een nieuwe kolom aan op een board (bv. eenmalig een "Briefing" long-text kolom).
export async function createColumn(boardId: string, title: string, columnType: string) {
  const query = `
    mutation CreateColumn($boardId: ID!, $title: String!, $columnType: ColumnType!) {
      create_column(board_id: $boardId, title: $title, column_type: $columnType) {
        id
        title
      }
    }
  `;

  return mondayRequest(query, { boardId, title, columnType });
}

export async function deleteColumn(boardId: string, columnId: string) {
  const query = `
    mutation DeleteColumn($boardId: ID!, $columnId: String!) {
      delete_column(board_id: $boardId, column_id: $columnId) {
        id
      }
    }
  `;
  return mondayRequest(query, { boardId, columnId });
}

// Zet de waarde van een kolom op een item — iedereen met toegang kan dit nadien
// gewoon in Monday zelf aanpassen en opslaan, in tegenstelling tot een update/comment.
export async function changeColumnValue(
  itemId: string,
  boardId: string,
  columnId: string,
  value: unknown
) {
  const query = `
    mutation ChangeColumnValue($itemId: ID!, $boardId: ID!, $columnId: String!, $value: JSON!) {
      change_column_value(item_id: $itemId, board_id: $boardId, column_id: $columnId, value: $value) {
        id
      }
    }
  `;

  return mondayRequest(query, { itemId, boardId, columnId, value: JSON.stringify(value) });
}

// Geeft het Monday user-ID terug dat bij het meegegeven token hoort — zo weten
// we welke Monday-persoon in de ACCOUNT-kolom gezet moet worden, zonder dat
// iemand apart zijn Monday user-ID moet opzoeken/doorgeven.
export async function getMe(apiToken: string): Promise<string | undefined> {
  const query = `query { me { id } }`;
  const data = await mondayRequest(query, {}, apiToken);
  return data?.me?.id;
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
